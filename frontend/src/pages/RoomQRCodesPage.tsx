/**
 * Check-In QR Codes Page
 *
 * A single directory of every check-in QR code in the department:
 *
 * - Room kiosk codes, grouped by station/facility. Every location gets a
 *   `display_code` when created; its QR encodes the public kiosk URL
 *   `/display/{code}`. Admins with locations.edit/manage can rotate a
 *   leaked code — the old URL stops resolving immediately. A room's NFC tag
 *   is written with `/locations/{id}/check-in` instead: a tag is readable by
 *   anyone who walks past, so it must not carry the kiosk's code.
 * - Apparatus shift check-in codes (when the Scheduling module is on and
 *   the viewer can see apparatus). Each QR encodes the permanent URL
 *   `/scheduling/checkin?apparatus={id}`, which resolves the apparatus's
 *   active shift at scan time — one printed card works for every shift.
 *
 * Print-friendly in two layouts: a compact cut-out card grid, or one
 * full-page sign per code for posting on doors and dashboards. Cards can
 * also be downloaded individually as PNGs for signage documents.
 *
 * URL: /locations/qr-codes
 */

import { useState, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Building2,
  Copy,
  Check,
  DoorOpen,
  Download,
  LayoutGrid,
  Loader2,
  Nfc,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  StickyNote,
  Truck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { locationsService } from '../services/api';
import type { Location } from '../services/api';
import { apparatusService } from '../modules/apparatus/services/api';
import type { ApparatusListItem } from '../modules/apparatus/types';
import { groupByStation } from '../utils/locationGrouping';
import { copyToClipboard } from '../utils/clipboard';
import { LoadFailedNotice } from '../components/training/LoadFailedNotice';
import { getErrorMessage } from '../utils/errorHandling';
import { useAuthStore } from '../stores/authStore';
import { useConfirm } from '../contexts/ConfirmContext';
import { useEnabledModules } from '../hooks/useEnabledModules';
import { useConnectedIntegrations } from '../hooks/useConnectedIntegrations';
import { NFC_ID_CARDS_INTEGRATION } from '../modules/membership/constants/idCards';
import { buildRoomCheckInUrl, buildShiftCheckInUrl, isNfcSupported } from '../constants/nfc';
import { NfcTagWriteButton } from '../components/nfc/NfcTagWriteButton';

/** Rasterize an inline QR SVG to a PNG download (white background for print/signage use). */
function downloadSvgAsPng(svg: SVGSVGElement, filename: string): void {
  const xml = new XMLSerializer().serializeToString(svg);
  const svgUrl = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(svgUrl);
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      toast.error('Failed to generate image');
      return;
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    const anchor = document.createElement('a');
    anchor.download = filename;
    anchor.href = canvas.toDataURL('image/png');
    anchor.click();
  };
  img.onerror = () => {
    URL.revokeObjectURL(svgUrl);
    toast.error('Failed to generate image');
  };
  img.src = svgUrl;
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'qr-code'
  );
}

/**
 * 'card' — compact cut-out for the grid sheet.
 * 'sign' — full-page poster (one per printed page) for posting on a door/dashboard.
 */
type QRCardVariant = 'card' | 'sign';
type QRCardIcon = 'station' | 'room' | 'apparatus';

const CARD_ICONS: Record<QRCardIcon, typeof DoorOpen> = {
  station: Building2,
  room: DoorOpen,
  apparatus: Truck,
};

function QRCard({
  title,
  subtitle,
  url,
  nfcUrl,
  icon,
  variant = 'card',
  onRegenerate,
  extraAction,
}: {
  title: string;
  /** Sign-variant context line, e.g. "Station 1 — Scan to check in" */
  subtitle?: string | undefined;
  url: string;
  /**
   * What a tag for this card should carry, or undefined when the viewer may
   * not write one. Differs from `url` for rooms: the QR opens the public
   * kiosk, but a tag must not carry the kiosk's code, so it names the room
   * instead and the member signs in to check in.
   */
  nfcUrl?: string | undefined;
  icon: QRCardIcon;
  variant?: QRCardVariant;
  onRegenerate?: (() => Promise<void>) | undefined;
  /** A further control for the actions row, e.g. the badge check-in switch. */
  extraAction?: ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const qrContainerRef = useRef<HTMLDivElement>(null);
  const isSign = variant === 'sign';
  const Icon = CARD_ICONS[icon];

  const handleCopy = async () => {
    try {
      await copyToClipboard(url);
      setCopied(true);
      toast.success('URL copied');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Failed to copy URL');
    }
  };

  const handleDownload = () => {
    const svg = qrContainerRef.current?.querySelector('svg');
    if (!svg) return;
    downloadSvgAsPng(svg, `qr-${slugify(title)}.png`);
  };

  const handleRegenerate = async () => {
    if (!onRegenerate) return;
    setIsRegenerating(true);
    try {
      await onRegenerate();
    } finally {
      setIsRegenerating(false);
    }
  };

  return (
    <div
      className={`card flex flex-col items-center text-center print:border-gray-300 ${isSign ? 'qr-sign p-8' : 'qr-card p-4'}`}
    >
      {/* The icon is inline in the heading rather than a flex sibling, so a
          title that wraps keeps it beside its first line instead of leaving it
          stranded at the left edge of a centred block. */}
      <h3
        className={`text-theme-text-primary font-semibold print:text-black ${isSign ? 'mb-1 text-3xl font-bold' : 'mb-2 text-sm'}`}
      >
        <Icon
          className="text-theme-text-muted mr-1.5 inline h-4 w-4 align-[-0.125em] print:hidden"
          aria-hidden="true"
        />
        {title}
      </h3>
      {isSign && subtitle && <p className="text-theme-text-secondary mb-4 text-lg print:text-black">{subtitle}</p>}
      {/* bg-white intentional for QR code readability in dark mode */}
      <div ref={qrContainerRef} className="rounded-lg bg-white p-2">
        <QRCodeSVG
          value={url}
          size={isSign ? 320 : 160}
          level="H"
          includeMargin
          title={`Check-in QR code for ${title}`}
        />
      </div>
      <p
        className={`text-theme-text-muted mt-2 font-mono break-all print:text-black ${isSign ? 'text-xs' : 'text-[10px]'}`}
      >
        {url}
      </p>
      <div className="no-print mt-2 flex flex-wrap items-center justify-center gap-3">
        <button
          onClick={() => {
            void handleCopy();
          }}
          className="text-theme-text-muted touch:min-h-11 flex items-center gap-1.5 text-xs transition-colors hover:text-blue-500"
        >
          {copied ? (
            <Check className="h-3 w-3 text-green-500" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          Copy URL
        </button>
        <button
          onClick={handleDownload}
          className="text-theme-text-muted touch:min-h-11 flex items-center gap-1.5 text-xs transition-colors hover:text-blue-500"
        >
          <Download className="h-3 w-3" aria-hidden="true" />
          Download PNG
        </button>
        {nfcUrl && <NfcTagWriteButton url={nfcUrl} label={title} />}
        {extraAction}
        {onRegenerate && (
          <button
            type="button"
            onClick={() => {
              if (!isRegenerating) void handleRegenerate();
            }}
            // aria-disabled for the same reason as the badge switch: the
            // confirmation it raises must be able to return focus here.
            aria-disabled={isRegenerating}
            title="Generate a new code — the current QR code stops working"
            className="text-theme-text-muted touch:min-h-11 flex items-center gap-1.5 text-xs transition-colors hover:text-red-500 aria-disabled:opacity-50"
          >
            <RefreshCw className={`h-3 w-3 ${isRegenerating ? 'animate-spin' : ''}`} aria-hidden="true" />
            Regenerate
          </button>
        )}
      </div>
    </div>
  );
}

function locationCardProps(location: Location): {
  title: string;
  subtitle: string;
  url: string;
  icon: QRCardIcon;
} {
  const isStation = Boolean(location.address && !location.building && !location.room_number);
  return {
    title: locationTitle(location),
    subtitle: `${location.building ? `${location.building} — ` : ''}Scan to check in`,
    url: `${window.location.origin}/display/${location.display_code}`,
    icon: isStation ? 'station' : 'room',
  };
}

function locationTitle(location: Location): string {
  return `${location.name}${location.room_number ? ` #${location.room_number}` : ''}`;
}

/**
 * Whether this room's public kiosk reads member ID cards. A tap there records
 * attendance with nobody signed in, so it is off until an officer turns it on
 * for a room that actually has a reader beside the door.
 */
function BadgeCheckInSwitch({
  location,
  onToggle,
}: {
  location: Location;
  onToggle: (location: Location) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const on = Boolean(location.nfc_badge_check_in_enabled);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`Badge check-in at ${locationTitle(location)}`}
      // aria-disabled, not disabled: turning it on asks for confirmation first,
      // and a disabled button cannot take focus back when that dialog closes,
      // which left a keyboard user at <body>.
      aria-disabled={saving}
      onClick={() => {
        if (saving) return;
        setSaving(true);
        void onToggle(location).finally(() => setSaving(false));
      }}
      className="text-theme-text-muted touch:min-h-11 flex items-center gap-1.5 text-xs"
    >
      <span className={`toggle-track-sm ${on ? 'bg-green-700' : 'bg-theme-surface-border'}`}>
        <span className={`toggle-knob-sm ${on ? 'translate-x-6' : 'translate-x-1'}`} />
      </span>
      Badge check-in
    </button>
  );
}

/**
 * Rooms a tag writer can tag but that have no kiosk card on this page — every
 * room, for a writer the backend withholds kiosk codes from (the Vice
 * President), and rooms with no kiosk code for everyone else. A room's tag
 * names the room, not the kiosk, so it never needed the code.
 */
function RoomTagList({
  rooms,
  tagUrl,
  renderSwitch,
}: {
  rooms: Location[];
  tagUrl: (room: Location) => string | undefined;
  renderSwitch?: ((room: Location) => ReactNode) | undefined;
}) {
  return (
    <section className="no-print">
      <h2 className="text-theme-text-primary mb-1 flex items-center gap-2 text-lg font-semibold">
        <Nfc className="h-5 w-5 text-red-500" aria-hidden="true" />
        Room NFC Tags
      </h2>
      <p className="text-theme-text-muted mb-3 text-sm">
        Write a tag for a room&apos;s door. Tapping it checks a member into whatever event is open in that room.
      </p>
      {isNfcSupported() ? (
        <ul className="card divide-theme-surface-border divide-y py-1">
          {rooms.map((room) => {
            const url = tagUrl(room);
            return (
              <li key={room.id} className="flex items-center justify-between gap-3 py-1">
                <span className="text-theme-text-primary min-w-0 text-sm break-words">{locationTitle(room)}</span>
                <span className="flex shrink-0 items-center gap-3">
                  {renderSwitch?.(room)}
                  {url && <NfcTagWriteButton url={url} label={locationTitle(room)} />}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-theme-text-muted text-sm">
          To write a room tag, open this page in Chrome on an Android phone.
        </p>
      )}
    </section>
  );
}

function apparatusCardProps(apparatus: ApparatusListItem): {
  title: string;
  subtitle: string;
  url: string;
  icon: QRCardIcon;
} {
  return {
    title: `${apparatus.unitNumber}${apparatus.name ? ` — ${apparatus.name}` : ''}`,
    subtitle: 'Scan to check in or out of your shift',
    url: buildShiftCheckInUrl({ apparatusId: apparatus.id }),
    icon: 'apparatus',
  };
}

export default function RoomQRCodesPage() {
  const { confirm } = useConfirm();
  const checkPermission = useAuthStore((s) => s.checkPermission);
  const { isModuleOn, isLoading: modulesLoading } = useEnabledModules();
  const [locations, setLocations] = useState<Location[]>([]);
  const [apparatus, setApparatus] = useState<ApparatusListItem[]>([]);
  const [isLocationsLoading, setIsLocationsLoading] = useState(true);
  const [isApparatusLoading, setIsApparatusLoading] = useState(true);
  // A list that did not load is said on the page: missing codes would
  // otherwise print as though there were none.
  const [locationsFailed, setLocationsFailed] = useState(false);
  const [apparatusFailed, setApparatusFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [roomTagKeys, setRoomTagKeys] = useState<Record<string, string>>({});
  const [layout, setLayout] = useState<'grid' | 'signs'>('grid');

  const canManage = checkPermission('locations.edit') || checkPermission('locations.manage');
  // Who may write which tag is the department's decision, not whoever can see
  // the code: leadership and the Facilities Manager tag rooms, leadership and
  // the Apparatus Officer tag apparatus.
  const canWriteRoomTags = checkPermission('locations.manage_nfc_tags');
  // Mirrors the Card Readers route; an apparatus-only viewer here is not offered it.
  const canViewReaders =
    canWriteRoomTags || checkPermission('locations.manage') || checkPermission('facilities.manage');
  const canWriteApparatusTags = checkPermission('apparatus.manage_nfc_tags');
  // The switch is offered only where it can work: a room's kiosk reads cards
  // only while the NFC ID Cards integration is connected, and the server
  // refuses to turn it on otherwise.
  const { isConnected } = useConnectedIntegrations({ enabled: canWriteRoomTags });
  const canSwitchBadgeCheckIn = canWriteRoomTags && isConnected(NFC_ID_CARDS_INTEGRATION);

  const handleBadgeToggle = async (location: Location) => {
    const enabling = !location.nfc_badge_check_in_enabled;
    if (
      enabling &&
      !(await confirm({
        title: 'Turn on badge check-in',
        message: `Members will be able to tap their ID card at the "${locationTitle(location)}" kiosk to check in to the event open there, or out if they are already in — with nobody signed in at the kiosk. Turn it on only where a card reader is mounted beside the display.`,
        confirmLabel: 'Turn on',
        cancelLabel: 'Leave it off',
      }))
    )
      return;
    try {
      const updated = await locationsService.setBadgeCheckIn(location.id, enabling);
      setLocations((prev) =>
        prev.map((l) =>
          l.id === updated.id ? { ...l, nfc_badge_check_in_enabled: updated.nfc_badge_check_in_enabled ?? enabling } : l
        )
      );
      toast.success(enabling ? 'Badge check-in turned on' : 'Badge check-in turned off');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to change badge check-in'));
    }
  };
  const badgeSwitch = (location: Location) =>
    canSwitchBadgeCheckIn ? <BadgeCheckInSwitch location={location} onToggle={handleBadgeToggle} /> : undefined;

  // A tag written without its room's code would send members to a page that
  // asks them to scan, so no Write button is offered until the codes are here.
  const roomTagUrl = (location: Location) => {
    const key = roomTagKeys[location.id];
    return canWriteRoomTags && key ? buildRoomCheckInUrl(location.id, key) : undefined;
  };
  const apparatusTagUrl = (a: ApparatusListItem) =>
    canWriteApparatusTags ? buildShiftCheckInUrl({ apparatusId: a.id }) : undefined;
  useEffect(() => {
    if (!canWriteRoomTags) return;
    locationsService
      .getCheckInTagKeys()
      .then(setRoomTagKeys)
      .catch(() => toast.error('Room tags cannot be written right now. Reload the page to try again.'));
  }, [canWriteRoomTags]);

  const canLoadApparatus =
    !modulesLoading &&
    isModuleOn('apparatus') &&
    isModuleOn('scheduling') &&
    (checkPermission('apparatus.view') || checkPermission('apparatus.manage'));

  // Both loads gate the page: rendering (and Print All) on locations alone
  // would let an admin print a directory missing every apparatus code.
  const isLoading = isLocationsLoading || isApparatusLoading;

  useEffect(() => {
    const load = async () => {
      try {
        setLocations(await locationsService.getLocations({ is_active: true }));
        setLocationsFailed(false);
      } catch {
        setLocationsFailed(true);
      } finally {
        setIsLocationsLoading(false);
      }
    };
    void load();
  }, [attempt]);

  useEffect(() => {
    let cancelled = false;
    if (!canLoadApparatus) {
      setApparatus([]);
      setApparatusFailed(false);
      setIsApparatusLoading(false);
      return undefined;
    }
    setIsApparatusLoading(true);
    const load = async () => {
      try {
        const items: ApparatusListItem[] = [];
        let page = 1;
        let totalPages = 1;
        do {
          const result = await apparatusService.getApparatusList({ page, pageSize: 100 });
          items.push(...result.items);
          totalPages = result.totalPages;
          page += 1;
        } while (page <= totalPages && !cancelled);
        if (!cancelled) {
          setApparatus(items);
          setApparatusFailed(false);
        }
      } catch {
        if (!cancelled) {
          setApparatus([]);
          setApparatusFailed(true);
        }
      } finally {
        if (!cancelled) setIsApparatusLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [canLoadApparatus, attempt]);

  const handleRegenerate = async (location: Location) => {
    if (
      !(await confirm({
        title: 'Regenerate QR code',
        message: `Generate a new code for "${location.name}"? The current QR code and kiosk URL stop working immediately — reprint the posted code and update any kiosk tablets.`,
        confirmLabel: 'Regenerate',
        cancelLabel: 'Keep current code',
      }))
    )
      return;
    try {
      const updated = await locationsService.regenerateDisplayCode(location.id);
      setLocations((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
      toast.success('New QR code generated');
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Failed to regenerate code'));
    }
  };

  const query = searchQuery.trim().toLowerCase();
  const matchesQuery = (l: Location) =>
    !query ||
    l.name.toLowerCase().includes(query) ||
    Boolean(l.building?.toLowerCase().includes(query)) ||
    Boolean(l.room_number?.toLowerCase().includes(query));
  const groups = groupByStation(locations.filter(matchesQuery));
  const filteredApparatus = query
    ? apparatus.filter((a) => a.unitNumber.toLowerCase().includes(query) || a.name?.toLowerCase().includes(query))
    : apparatus;
  const tagOnlyRooms = canWriteRoomTags ? locations.filter((l) => !l.display_code && matchesQuery(l)) : [];
  const hasAnyCodes =
    locations.some((l) => l.display_code) || apparatus.length > 0 || (canWriteRoomTags && locations.length > 0);
  const failedLists = [...(locationsFailed ? ['room'] : []), ...(apparatusFailed ? ['apparatus'] : [])];
  const nothingMatches = groups.length === 0 && filteredApparatus.length === 0 && tagOnlyRooms.length === 0;

  return (
    <div className="mx-auto max-w-7xl space-y-6">
      {/* Header */}
      <div className="no-print">
        <Link
          to="/locations"
          className="text-theme-text-muted hover:text-theme-text-primary touch:min-h-11 mb-2 inline-flex items-center gap-1.5 text-sm transition-colors"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Back to Locations
        </Link>
        <div className="page-header gap-3 sm:items-center">
          <div className="page-header-title">
            <h1 className="text-theme-text-primary text-2xl font-bold sm:text-3xl">Check-In QR Codes</h1>
            <p className="text-theme-text-secondary mt-1">
              {layout === 'grid'
                ? 'Every check-in QR code in one place — room kiosk codes and apparatus shift check-in. Print this page, cut out the cards, and post each code where it belongs.'
                : 'Full-page signs, one code per printed page — post them on doors and dashboards.'}
            </p>
          </div>
          <div className="page-header-actions flex flex-wrap items-center gap-2">
            {canViewReaders && (
              <Link to="/locations/card-readers" className="btn-secondary flex items-center gap-2">
                <Nfc className="h-4 w-4" aria-hidden="true" /> Card Readers
              </Link>
            )}
            <button onClick={() => window.print()} className="btn-primary flex items-center gap-2">
              <Printer className="h-4 w-4" aria-hidden="true" /> Print All
            </button>
          </div>
        </div>

        {/* Search + layout toggle */}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="field-min relative max-w-xs flex-1">
            <Search className="text-theme-text-muted absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search rooms or apparatus..."
              placeholder="Search rooms or apparatus..."
              className="form-input placeholder-theme-text-muted py-2 pr-4 pl-10"
            />
          </div>
          <div
            className="border-theme-surface-border flex items-center overflow-hidden rounded-lg border text-sm"
            role="group"
            aria-label="Print layout"
          >
            <button
              onClick={() => setLayout('grid')}
              aria-pressed={layout === 'grid'}
              className={`focus-ring-inset touch:min-h-11 flex items-center gap-1.5 px-3 py-2 transition-colors ${
                layout === 'grid'
                  ? 'bg-theme-surface-hover text-theme-text-primary font-medium'
                  : 'text-theme-text-muted hover:text-theme-text-primary'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" /> Cut-out cards
            </button>
            <button
              onClick={() => setLayout('signs')}
              aria-pressed={layout === 'signs'}
              className={`focus-ring-inset border-theme-surface-border touch:min-h-11 flex items-center gap-1.5 border-l px-3 py-2 transition-colors ${
                layout === 'signs'
                  ? 'bg-theme-surface-hover text-theme-text-primary font-medium'
                  : 'text-theme-text-muted hover:text-theme-text-primary'
              }`}
            >
              <StickyNote className="h-3.5 w-3.5" aria-hidden="true" /> Room signs
            </button>
          </div>
        </div>
      </div>

      {/* Print-only title so the cut-out sheet is self-explanatory; signs carry their own name */}
      {layout === 'grid' && <h1 className="hidden text-xl font-bold text-black print:block">Check-In QR Codes</h1>}

      {!isLoading && failedLists.length > 0 && (
        <LoadFailedNotice
          className="no-print"
          message={`The ${failedLists.join(' and ')} codes could not be loaded, so they are missing below and from anything printed.`}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      )}

      {isLoading ? (
        <div className="flex items-center justify-center py-20" role="status" aria-live="polite">
          <Loader2 className="text-theme-text-muted h-8 w-8 animate-spin" />
        </div>
      ) : nothingMatches && failedLists.length > 0 ? null : nothingMatches ? (
        <div className="py-20 text-center">
          <QrCode className="text-theme-text-muted mx-auto mb-3 h-12 w-12" />
          {hasAnyCodes ? (
            <>
              <h3 className="text-theme-text-primary mb-1 text-lg font-medium">Nothing matches your search</h3>
              <p className="text-theme-text-muted mb-4">Try a different room, station, or apparatus name.</p>
            </>
          ) : (
            <>
              <h3 className="text-theme-text-primary mb-1 text-lg font-medium">No QR codes yet</h3>
              <p className="text-theme-text-muted mb-4">
                QR codes are generated automatically when you add stations and rooms.
              </p>
              <Link to="/locations" className="btn-primary inline-flex items-center gap-2 py-2.5">
                Set Up Locations
              </Link>
            </>
          )}
        </div>
      ) : layout === 'signs' ? (
        <div className="mx-auto max-w-lg space-y-6 print:max-w-none">
          {groups
            .flatMap((group) => group.locations)
            .map((location) => (
              <QRCard
                key={location.id}
                {...locationCardProps(location)}
                nfcUrl={roomTagUrl(location)}
                extraAction={badgeSwitch(location)}
                variant="sign"
                onRegenerate={canManage ? () => handleRegenerate(location) : undefined}
              />
            ))}
          {filteredApparatus.map((a) => (
            <QRCard key={a.id} {...apparatusCardProps(a)} nfcUrl={apparatusTagUrl(a)} variant="sign" />
          ))}
          {tagOnlyRooms.length > 0 && (
            <RoomTagList rooms={tagOnlyRooms} tagUrl={roomTagUrl} renderSwitch={badgeSwitch} />
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {groups.map((group) => (
            <section key={group.name}>
              <h2 className="text-theme-text-primary mb-3 flex items-center gap-2 text-lg font-semibold print:text-black">
                <Building2 className="h-5 w-5 text-red-500 print:hidden" aria-hidden="true" />
                {group.name}
              </h2>
              <div className="card-grid gap-4 print:grid-cols-2">
                {group.locations.map((location) => (
                  <QRCard
                    key={location.id}
                    {...locationCardProps(location)}
                    nfcUrl={roomTagUrl(location)}
                    extraAction={badgeSwitch(location)}
                    onRegenerate={canManage ? () => handleRegenerate(location) : undefined}
                  />
                ))}
              </div>
            </section>
          ))}
          {filteredApparatus.length > 0 && (
            <section>
              <h2 className="text-theme-text-primary mb-1 flex items-center gap-2 text-lg font-semibold print:text-black">
                <Truck className="h-5 w-5 text-red-500 print:hidden" aria-hidden="true" />
                Apparatus Shift Check-In
              </h2>
              <p className="text-theme-text-muted no-print mb-3 text-sm">
                Permanent codes — scanning resolves the apparatus's active shift, so one printed card covers every
                shift.
              </p>
              <div className="card-grid gap-4 print:grid-cols-2">
                {filteredApparatus.map((a) => (
                  <QRCard key={a.id} {...apparatusCardProps(a)} nfcUrl={apparatusTagUrl(a)} />
                ))}
              </div>
            </section>
          )}
          {tagOnlyRooms.length > 0 && (
            <RoomTagList rooms={tagOnlyRooms} tagUrl={roomTagUrl} renderSwitch={badgeSwitch} />
          )}
        </div>
      )}

      <style>{`
        @media print {
          .qr-card { break-inside: avoid; }
          .qr-sign { break-after: page; break-inside: avoid; border: none; }
        }
      `}</style>
    </div>
  );
}
