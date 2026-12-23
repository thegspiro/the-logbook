const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
/** Month 1 to 12 by name. */
export const monthName = (month: number): string => MONTHS[month - 1] ?? '';

/** A stored slug such as `deputy_chief` in words, for one no list names. */
export const slugInWords = (slug: string): string =>
  slug
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

const UUID_SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Whether a stored course is an id rather than a name typed before the picker existed. */
export const isUuid = (value: string): boolean => UUID_SHAPE.test(value);
