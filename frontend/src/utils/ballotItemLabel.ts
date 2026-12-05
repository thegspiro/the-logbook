/**
 * How a ballot item, or the results contest it becomes, is named on screen.
 *
 * A ballot item can be saved without a title. The backend then keys its
 * results contest by the item's position or, failing that, its id, so a raw
 * id reached the page wherever the item was named. Every such place uses
 * these helpers so the item reads the same everywhere.
 */

export const UNTITLED_BALLOT_ITEM = 'Untitled item';

export const ballotItemTitle = (item: { title?: string | null }): string => item.title?.trim() || UNTITLED_BALLOT_ITEM;

/**
 * A results contest's name: its label (the item title) when it has one, else
 * its position — unless that "position" is only the ballot item's own id.
 */
export const contestName = (contest: {
  position: string;
  label?: string | null | undefined;
  ballot_item_id?: string | null | undefined;
}): string => {
  const label = contest.label?.trim();
  if (label) return label;
  if (contest.ballot_item_id && contest.position === contest.ballot_item_id) return UNTITLED_BALLOT_ITEM;
  return contest.position;
};
