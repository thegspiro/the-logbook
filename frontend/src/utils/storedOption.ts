export interface SelectOption {
  value: string;
  label: string;
  /** Listed, but not a choice: its label says why. */
  disabled?: boolean | undefined;
}

/**
 * The options for a select that edits a stored value, with that value added
 * when the list no longer offers it (a retired rank, say). Without its own
 * option the browser shows the blank one, and the next save clears the value.
 */
export const withStoredOption = (
  options: SelectOption[],
  stored: string | null | undefined,
  label = ''
): SelectOption[] =>
  !stored || options.some((option) => option.value === stored)
    ? options
    : [...options, { value: stored, label: label || stored }];
