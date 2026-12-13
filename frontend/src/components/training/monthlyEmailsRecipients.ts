/**
 * Who a monthly training email's position setting reaches, as far as the
 * settings screen can tell from the positions list it loaded.
 */

export interface PositionOption {
  key: string;
  label: string;
  /** Current members holding it who have an email; unknown when absent. */
  holders?: number | undefined;
  /** Office keys that expand to this position, as the backend resolves them. */
  offices?: string[] | undefined;
}

/**
 * Whether none of *selected* reaches anyone, resolved the way the send does:
 * a key names a position by slug or, as an office key, every position that
 * holds that office. Says nothing when it cannot tell (no position list, or
 * a count missing), rather than warn about a department it has not read.
 */
export const reachesNobody = (selected: string[], options: PositionOption[]): boolean => {
  if (options.length === 0) return false;
  for (const key of selected) {
    for (const option of options) {
      if (option.key !== key && !(option.offices ?? []).includes(key)) continue;
      if (option.holders === undefined || option.holders > 0) return false;
    }
  }
  return true;
};
