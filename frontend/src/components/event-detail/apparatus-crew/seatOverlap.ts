import { isAxiosError } from 'axios';
import type { ConfirmOptions } from '../../../contexts/ConfirmContext';
import type { CrewBoard } from '../../../types/apparatusEvent';
import { getErrorMessage } from '../../../utils/errorHandling';

/** The server's answer when a member already crews another night at the same time (AP2-23). */
function isSeatOverlap(err: unknown): boolean {
  if (!isAxiosError(err) || err.response?.status !== 409) return false;
  const data = err.response.data as { detail?: { code?: unknown } } | undefined;
  return data?.detail?.code === 'seat_overlap';
}

/**
 * Seat a member, and when they are already on another night's crew at the same
 * time, ask the coordinator before sending it again with the override.
 * Null means they chose not to.
 */
export async function seatDespiteOverlap(
  confirm: (options: ConfirmOptions) => Promise<boolean>,
  send: (overrideOverlap: boolean) => Promise<CrewBoard>
): Promise<CrewBoard | null> {
  try {
    return await send(false);
  } catch (err) {
    if (!isSeatOverlap(err)) throw err;
    const goAhead = await confirm({
      title: 'Put them on both crews?',
      message: `${getErrorMessage(err, 'This member is on another crew at the same time.')} They keep that seat too.`,
      confirmLabel: 'Assign anyway',
      cancelLabel: 'Choose someone else',
      variant: 'warning',
    });
    return goAhead ? send(true) : null;
  }
}
