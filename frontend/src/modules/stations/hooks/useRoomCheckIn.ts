import { useEffect, useState } from 'react';
import { stationDeviceService } from '../services/api';
import type { RoomCheckIn } from '../types';

/** Codes change every minute, and the last one still works for a while. */
const POLL_MS = 30_000;
/** A failed check is made again sooner; a second one in a row clears the code. */
const RETRY_MS = 5_000;

/** The events open for check-in in the station's room, while `active`. */
export function useRoomCheckIn(active: boolean): RoomCheckIn | null {
  const [room, setRoom] = useState<RoomCheckIn | null>(null);

  useEffect(() => {
    if (!active) return undefined;
    let stopped = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      try {
        const found = await stationDeviceService.roomCheckIn();
        failures = 0;
        if (!stopped) setRoom(found);
      } catch {
        failures += 1;
        // An old code is refused after a scan, so none is better.
        if (!stopped && failures > 1) setRoom(null);
      }
      if (!stopped) timer = setTimeout(() => void check(), failures ? RETRY_MS : POLL_MS);
    };
    void check();
    return () => {
      stopped = true;
      clearTimeout(timer);
      setRoom(null);
    };
  }, [active]);

  return room;
}
