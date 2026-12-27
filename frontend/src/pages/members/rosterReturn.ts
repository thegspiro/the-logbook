/**
 * The roster a member's profile was opened from, for its Back to Members.
 *
 * A dashboard link opens the roster on a status without replacing the filters
 * the viewer chose, so plain `/members` is a different list from the one they
 * left. The profile is handed that list's address in the navigation state.
 */

export const ROSTER_PATH = '/members';

export interface RosterReturnState {
  roster: string;
}

/** The address to go back to, or the plain roster when a profile was opened from anywhere else. */
export function rosterReturnPath(state: unknown): string {
  if (typeof state !== 'object' || state === null || !('roster' in state)) return ROSTER_PATH;
  const { roster } = state;
  return typeof roster === 'string' && roster.startsWith(`${ROSTER_PATH}?`) ? roster : ROSTER_PATH;
}
