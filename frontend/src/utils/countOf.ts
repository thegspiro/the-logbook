import { formatNumber } from './dateFormatting';

/** A count with its noun: "1 shift", "1,204 shifts". `many` is for a plural that is not one + "s". */
export const countOf = (count: number, one: string, many = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;
