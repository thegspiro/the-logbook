/**
 * Per-member state that must not outlive a session, cleared by the auth store
 * at sign-in and sign-out without the auth store importing it.
 *
 * The auth store is on the first load, so importing a module's store from it
 * pulls that store and its API client into the initial bundle. A store
 * registers its reset here when its own module loads instead; a store that
 * never loaded holds nothing from the previous member and has nothing to clear.
 */
const resets = new Set<() => void>();

export function registerSessionReset(reset: () => void): void {
  resets.add(reset);
}

export function runSessionResets(): void {
  for (const reset of resets) reset();
}
