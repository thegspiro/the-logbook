/**
 * The minutes between two times typed into a dialog, or null when the second is
 * not after the first: the save refuses that, and "-90 minutes" is no duration.
 */
export const minutesBetween = (start: string, end: string): number | null => {
  const minutes = Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000);
  return minutes > 0 ? minutes : null;
};
