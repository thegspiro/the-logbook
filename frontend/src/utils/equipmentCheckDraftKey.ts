const STANDALONE = 'standalone';

/**
 * The shift half of a draft's key. A check outside a shift has none, and two
 * trucks checked off one shared checklist are two drafts, so the truck stands
 * in for it.
 */
export function draftShiftId(shiftId: string | null | undefined, apparatusId?: string): string {
  return shiftId ?? (apparatusId ? `${STANDALONE}:${apparatusId}` : STANDALONE);
}

export function isStandaloneDraft(draftShift: string): boolean {
  return draftShift === STANDALONE || draftShift.startsWith(`${STANDALONE}:`);
}
