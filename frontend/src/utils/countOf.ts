import { formatNumber } from './dateFormatting';

/** A count with its noun: "1 record", "2,000 records". */
export const countOf = (count: number, one: string, many = `${one}s`): string =>
  `${formatNumber(count)} ${count === 1 ? one : many}`;
