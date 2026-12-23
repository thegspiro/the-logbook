export interface SelectOption {
  value: string;
  label: string;
}

/**
 * The options for a select that edits a stored value, with that value added
 * when the list no longer offers it (a retired rank, say). Without its own
 * option the browser shows the blank one, and the next save clears the value.
 */
export const withStoredOption = (
  options: SelectOption[],
  stored: string | null | undefined,
  label: string
): SelectOption[] =>
  !stored || options.some((option) => option.value === stored)
    ? options
    : [...options, { value: stored, label: label || stored }];
