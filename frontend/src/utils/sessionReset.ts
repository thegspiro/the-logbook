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

/** Returns a function that unregisters the reset, for a test to clean up. */
export function registerSessionReset(reset: () => void): () => void {
  resets.add(reset);
  return () => {
    resets.delete(reset);
  };
}

export function runSessionResets(): void {
  // Every reset runs even if one throws: stopping at the first would leave the
  // stores after it holding the previous member's records. The first failure
  // is rethrown once all have run, so a broken reset still fails loudly.
  let firstFailure: { error: unknown } | null = null;
  for (const reset of resets) {
    try {
      reset();
    } catch (error: unknown) {
      firstFailure ??= { error };
    }
  }
  if (firstFailure) throw firstFailure.error;
}
