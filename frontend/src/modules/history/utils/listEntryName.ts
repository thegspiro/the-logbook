/** A managed list's entry as a filter names it. Retired entries are offered in
 * filters, because the records that still carry one can be found no other way. */
export const listEntryName = (entry: { name: string; is_retired: boolean }): string =>
  entry.is_retired ? `${entry.name} (retired)` : entry.name;
