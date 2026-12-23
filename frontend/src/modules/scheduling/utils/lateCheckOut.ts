/**
 * What a member is told when their own check-out came more than an hour after
 * the shift ended. The server records the check-out at that hour and returns
 * `check_out_capped` (owner decision 2026-12-15); `hours` is the figure it
 * credited, already formatted.
 */
export function lateCheckOutMessage(hours: string): string {
  return `Checked out. Your time counts to one hour after the shift ended (${hours} hrs). An officer can correct it.`;
}
