import React, { useEffect, useState, useCallback } from 'react';
import { useParams, Link } from 'react-router';
import { QRCodeSVG } from 'qrcode.react';
import { QrCode } from 'lucide-react';
import { eventService } from '../services/api';
import type { QRCheckInData } from '../types/event';
import { getErrorMessage, toAppError } from '../utils/errorHandling';
import { useTimezone } from '../hooks/useTimezone';
import { formatShortDateTime } from '../utils/dateFormatting';
import { getEventTypeLabel } from '../utils/eventHelpers';
import { NfcTagWriter } from '../components/nfc/NfcTagWriter';
import { NfcTapHint } from '../components/nfc/NfcTapHint';
import { useAuthStore } from '../stores/authStore';
import { buildEventCheckInUrl } from '../constants/nfc';
import { EventsPageHeader } from '../components/events/EventsPageHeader';
import { GuestCheckInQRCard } from '../components/events/GuestCheckInQRCard';

/**
 * Event QR Code Page
 *
 * Displays a QR code for event check-in. The QR code is only valid
 * within a specific time window (1 hour before event start until event end).
 *
 * The code changes every minute (EV2-10), so it is shown on a screen, never
 * printed, and only to the people running the event. An events.manage holder
 * also sees the event's guest QR code, for visitors who are not members, which
 * does not change and can be printed (see GuestCheckInQRCard).
 */
const EventQRCodePage: React.FC = () => {
  const { id: eventId } = useParams<{ id: string }>();
  // Any member may open this page; writing a tag for the event is the
  // organizer's job, the same people who can edit the event.
  const canWriteTags = useAuthStore((s) => s.checkPermission)('events.manage');
  const userTz = useTimezone();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [qrData, setQrData] = useState<QRCheckInData | null>(null);
  const [printingGuestCode, setPrintingGuestCode] = useState(false);
  // The last refresh failed, so the code on screen is running out.
  const [stale, setStale] = useState(false);

  // Prefer the organization timezone from the API response so times display
  // correctly even when viewed on a kiosk/shared device whose system clock
  // or user profile may be set to a different timezone.
  const tz = qrData?.timezone || userTz;
  const hasDataRef = React.useRef(false);

  const fetchQRData = useCallback(
    async (isRefresh = false) => {
      if (!eventId) return;

      try {
        if (!isRefresh) setError(null);
        const data = await eventService.getQRCheckInData(eventId);
        setQrData(data);
        hasDataRef.current = true;
        setError(null);
        setStale(false);
      } catch (err: unknown) {
        // On refresh, a dropped connection keeps the code on the door. A
        // refusal (4xx: the event was cancelled, ended or finalized) takes it
        // down: the kiosk kept saying check-in was open while every scan
        // failed on the member's phone.
        const status = toAppError(err).status;
        const refused = status !== undefined && status >= 400 && status < 500;
        if (!isRefresh || !hasDataRef.current || refused) {
          if (refused) {
            setQrData(null);
            hasDataRef.current = false;
          }
          setError(getErrorMessage(err, 'Failed to load QR code'));
        } else {
          setStale(true);
        }
      } finally {
        setLoading(false);
      }
    },
    [eventId]
  );

  useEffect(() => {
    if (!eventId) return;
    void fetchQRData(false);

    // Every 30 seconds: the code changes each minute and each one is accepted
    // for two to three, so the one on screen always has time left on it.
    const interval = setInterval(() => {
      void fetchQRData(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [eventId, fetchQRData]);

  // Printing waits for the render, so the sheet holds the guest code as shown.
  useEffect(() => {
    if (!printingGuestCode) return;
    window.print();
    setPrintingGuestCode(false);
  }, [printingGuestCode]);

  // Every state draws the header, so the strip and the way back to the event
  // do not vanish while the code loads or when it cannot. The event's name
  // comes with the code; until then the crumb says "Event".
  const header = (
    <div className="print:hidden">
      <EventsPageHeader
        icon={QrCode}
        title="Event Check-In QR Code"
        breadcrumbLabel="QR Code"
        parentCrumbs={eventId ? [{ label: qrData?.event_name || 'Event', path: `/events/${eventId}` }] : undefined}
      />
    </div>
  );

  if (loading) {
    return (
      <div className="mx-auto min-h-screen max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {header}
        <div className="text-theme-text-secondary py-16 text-center" role="status">
          Loading QR code…
        </div>
      </div>
    );
  }

  if (error && !qrData) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {header}
        <div className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-4">
          <p role="alert" className="text-red-700 dark:text-red-400">
            {error}
          </p>
        </div>
        <Link
          to={eventId ? `/events/${eventId}` : '/events'}
          className="text-blue-700 hover:text-blue-500 dark:text-blue-400"
        >
          &larr; {eventId ? 'Back to Event' : 'Back to Events'}
        </Link>
      </div>
    );
  }

  if (!qrData) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
        {header}
        <div className="mb-4 rounded-lg border border-yellow-500/30 bg-yellow-500/10 p-4">
          <p className="text-yellow-700 dark:text-yellow-300">No QR code data available</p>
        </div>
        <Link
          to={eventId ? `/events/${eventId}` : '/events'}
          className="text-blue-700 hover:text-blue-500 dark:text-blue-400"
        >
          &larr; {eventId ? 'Back to Event' : 'Back to Events'}
        </Link>
      </div>
    );
  }

  const checkInUrl = eventId && qrData.check_in_code ? buildEventCheckInUrl(eventId, qrData.check_in_code) : '';
  const tagUrl = eventId && qrData.nfc_tag_key ? buildEventCheckInUrl(eventId, qrData.nfc_tag_key) : '';

  return (
    <div className="mx-auto min-h-screen max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      {/* Not on the printout: the sheet is the code and the event it admits
          to, taped up at the door, not a page of the app. */}
      {header}
      {/* The code keeps its width under the full-width strip. */}
      <div className="mx-auto max-w-4xl">
        {/* Event Info */}
        <div className="bg-theme-surface mb-6 rounded-lg p-6 shadow-md backdrop-blur-xs">
          <h2 className="text-theme-text-primary mb-2 text-2xl font-semibold">{qrData.event_name}</h2>

          <div className="text-theme-text-secondary space-y-2">
            {qrData.event_type && (
              <p>
                <span className="font-medium">Type:</span> {getEventTypeLabel(qrData.event_type)}
              </p>
            )}

            {qrData.location && (
              <p>
                <span className="font-medium">Location:</span> {qrData.location}
              </p>
            )}

            <p>
              <span className="font-medium">Scheduled:</span> {formatShortDateTime(qrData.start_datetime, tz)} -{' '}
              {formatShortDateTime(qrData.end_datetime, tz)}
            </p>

            <p>
              <span className="font-medium">Check-in Available:</span> {formatShortDateTime(qrData.check_in_start, tz)}{' '}
              - {formatShortDateTime(qrData.check_in_end, tz)}
            </p>
          </div>
        </div>

        {/* QR Code Section */}
        <div
          className="bg-theme-surface rounded-lg p-8 shadow-md backdrop-blur-xs print:hidden"
          data-testid="member-qr-section"
        >
          {/* can_check_in, not is_valid: a Flexible/Window event admits a tap up
            to an hour before its official window with a notice, so a code
            withheld on is_valid alone would be withheld while the backend was
            still accepting scans. is_valid remains the strict on-time window
            used for the "Check-in Not Available" time range below.
            EventSelfCheckInPage gates its Check In button on the same field. */}
          {qrData.can_check_in && !checkInUrl ? (
            <div className="text-center">
              <h3 className="text-theme-text-primary mb-4 text-xl font-semibold">Scan the Code at the Event</h3>
              <p className="text-theme-text-secondary mb-6">
                Only the people running this event can show its check-in code. When you arrive, scan the code on display
                there.
              </p>
              <Link to={`/events/${eventId ?? ''}/check-in`} className="btn-success inline-flex items-center px-6">
                Check In
              </Link>
            </div>
          ) : qrData.can_check_in ? (
            <div className="text-center">
              <div className="mb-6">
                <div className="inline-flex items-center rounded-full bg-green-100 px-4 py-2 text-green-800 dark:bg-green-500/20 dark:text-green-400">
                  <svg aria-hidden="true" className="mr-2 h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z"
                      clipRule="evenodd"
                    />
                  </svg>
                  Check-in is Active
                </div>
              </div>

              <h3 className="text-theme-text-primary mb-4 text-xl font-semibold">Scan to Check In</h3>

              <p className="text-theme-text-secondary mb-6">Members scan this code to check themselves in</p>

              {/* QR Code */}
              <div className="mb-6 flex justify-center">
                <div className="qr-container">
                  <QRCodeSVG value={checkInUrl} size={300} level="H" includeMargin={true} />
                </div>
              </div>
              {stale && (
                <div className="alert-warning mb-6" role="status">
                  <p className="text-theme-alert-warning-text text-sm">
                    The connection was lost, so this code may stop working. It updates by itself when the connection
                    returns.
                  </p>
                </div>
              )}

              {/* Instructions */}
              <div className="alert-info text-left">
                <h4 className="text-theme-alert-info-title mb-2 font-semibold">Instructions:</h4>
                <ol className="text-theme-alert-info-text list-inside list-decimal space-y-1">
                  <li>Leave this page open on a screen at the event. The code changes every minute</li>
                  <li>Members scan the code with their phone camera</li>
                  <li>Members sign in if they aren&apos;t already</li>
                  <li>Members tap Check In to record their attendance</li>
                </ol>
              </div>

              <NfcTapHint action="check in" />
              {tagUrl && canWriteTags && <NfcTagWriter url={tagUrl} targetLabel={qrData.event_name} />}
            </div>
          ) : (
            <div className="text-center">
              <div className="mb-6">
                <div className="inline-flex items-center rounded-full bg-red-100 px-4 py-2 text-red-800 dark:bg-red-500/20 dark:text-red-400">
                  <svg aria-hidden="true" className="mr-2 h-5 w-5" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                      clipRule="evenodd"
                    />
                  </svg>
                  Check-in Not Available
                </div>
              </div>

              <h3 className="text-theme-text-primary mb-4 text-xl font-semibold">QR Code Check-In Window</h3>

              <div className="alert-warning mb-6">
                <p className="text-theme-alert-warning-text mb-2">
                  Check-in is only available during the following time window:
                </p>
                <p className="text-theme-alert-warning-title font-semibold">
                  {formatShortDateTime(qrData.check_in_start, tz)} - {formatShortDateTime(qrData.check_in_end, tz)}
                </p>
                {qrData.actual_end_time && new Date(qrData.actual_end_time) < new Date(qrData.end_datetime) && (
                  <p className="text-theme-alert-warning-text mt-2 text-sm">This event was ended early.</p>
                )}
              </div>

              {/*
              The QR code is withheld until the window opens. A greyed-out code
              was still a scannable code: a phone camera reads it through the
              opacity, so members photographed it early and hit a check-in that
              refuses them, with nothing on screen explaining why. The
              placeholder keeps the same footprint so the layout does not jump
              when the window opens and the real code takes its place.
            */}
              <div className="mb-4 flex justify-center">
                <div
                  className="border-theme-surface-border text-theme-text-muted flex h-[250px] w-[250px] flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 text-center"
                  data-testid="qr-code-placeholder"
                >
                  <QrCode className="h-12 w-12" aria-hidden="true" />
                  <span className="text-sm font-medium">QR code hidden until check-in opens</span>
                </div>
              </div>
              <p className="text-theme-text-muted text-sm">
                The QR code will appear here when the check-in window opens. This page refreshes automatically.
              </p>
              {/* The "how it works" steps only render once the window is open,
                and this is where a member lands from the event page days
                early — wondering whether they are meant to show this code or
                scan it. */}
              <p className="text-theme-text-muted mt-2 text-sm">
                This code is put on display at the event. When you arrive, scan it with your phone camera to check
                yourself in.
              </p>
            </div>
          )}
        </div>

        {/* Withheld outside the guest window, like the member code above; the
            card decides from the backend's own guest sign-in rule. */}
        {eventId && (
          <div className="mt-6" data-testid="guest-qr-section">
            <GuestCheckInQRCard
              eventId={eventId}
              eventName={qrData.event_name}
              allowGuestCheckIn={qrData.allow_guest_check_in ?? false}
              showOffHint
              onPrint={() => setPrintingGuestCode(true)}
              timezone={qrData.timezone}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default EventQRCodePage;
