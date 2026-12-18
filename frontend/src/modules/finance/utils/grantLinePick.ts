/**
 * A grant picked on a Finance form with none of its lines (`GrantLineSelect`).
 * The value a form sends is the line alone, so a grant with no line would save
 * as "not paid from a grant" and its spending would never reach the grant's
 * ledger. Every host form refuses that save with `GRANT_LINE_REQUIRED` on the
 * line select instead.
 */

export const GRANT_LINE_REQUIRED = "Choose the grant's budget line, or choose Not paid from a grant";

/** Whether a grant is picked and none of its lines is, so a save must refuse. */
export const grantLineMissing = (pendingGrant: string, lineId: string | undefined): boolean =>
  Boolean(pendingGrant) && !lineId;

/** The line select's element id, for a host to focus with its refusal. */
export const grantLineFieldId = (pickerId: string): string => `${pickerId}-line`;
