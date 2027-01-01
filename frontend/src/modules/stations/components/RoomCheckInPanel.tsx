/**
 * The check-in code of the event in a station's room, beside the sign-in code.
 * One event at a time, and one code at a time: a third code on the screen
 * would be scanned by mistake.
 */
import React, { useEffect, useState } from 'react';
import { buildEventCheckInUrl } from '../../../constants/nfc';
import { formatTime } from '../../../utils/dateFormatting';
import type { RoomCheckIn } from '../types';
import { StationCode } from './StationCode';

const NEXT_EVENT_MS = 10_000;
/** Then the members' code comes back by itself. */
const GUEST_CODE_MS = 60_000;

export const RoomCheckInPanel: React.FC<{ room: RoomCheckIn }> = ({ room }) => {
  const { events, timezone } = room;
  const [turn, setTurn] = useState(0);
  // The event whose guest code is up, so a guest's code never turns into the
  // next event's under their phone.
  const [guestEventId, setGuestEventId] = useState<string | null>(null);
  const guestEvent = events.find((e) => e.event_id === guestEventId && e.guest_display_code);
  const event = guestEvent ?? events[turn % events.length];
  const several = events.length > 1;
  const guestOpen = guestEvent !== undefined;

  useEffect(() => {
    if (!several || guestOpen) return undefined;
    const timer = setInterval(() => setTurn((t) => t + 1), NEXT_EVENT_MS);
    return () => clearInterval(timer);
  }, [several, guestOpen]);

  useEffect(() => {
    if (!guestOpen) return undefined;
    const timer = setTimeout(() => setGuestEventId(null), GUEST_CODE_MS);
    return () => clearTimeout(timer);
  }, [guestOpen]);

  if (!event) return null;

  return (
    <section aria-labelledby="room-check-in" className="flex min-w-0 flex-1 flex-col items-center gap-3">
      <h2 id="room-check-in" className="text-theme-text-primary text-2xl font-bold">
        {guestEvent ? 'Guest sign-in' : 'Check in to the event'}
      </h2>
      {guestEvent ? (
        <StationCode
          half
          value={`${window.location.origin}/display/${guestEvent.guest_display_code ?? ''}/events/${guestEvent.event_id}/guest`}
          label={`Guest sign-in code for ${event.event_name}`}
        />
      ) : (
        <StationCode
          half
          value={buildEventCheckInUrl(event.event_id, event.check_in_code)}
          label={`Check-in code for ${event.event_name}`}
        />
      )}
      <div className="max-w-full">
        <p className="text-theme-text-primary line-clamp-2 text-lg font-semibold break-words">{event.event_name}</p>
        <p className="text-theme-text-secondary text-base">
          {formatTime(event.start_datetime, timezone ?? undefined)} to{' '}
          {formatTime(event.end_datetime, timezone ?? undefined)}
          {several && `, event ${events.indexOf(event) + 1} of ${events.length} here now`}
        </p>
      </div>
      {event.guest_display_code && (
        <button
          type="button"
          onClick={() => setGuestEventId(guestEvent ? null : event.event_id)}
          className="btn-secondary min-h-12 px-6 text-base font-semibold"
        >
          {guestEvent ? 'Show the members’ code' : 'I am a guest'}
        </button>
      )}
    </section>
  );
};
