/**
 * The physicals information page's path, on its own.
 *
 * The side and top navigation import it, and they are in the first-load
 * bundle; importing it from `types` pulled that whole module in with it and
 * put the first load over its budget.
 */
export const SCREENING_INFO_PATH = '/medical-screening/info';

/** The Chief's list; imported by the navigation, as above. */
export const FIRST_ANNUALS_PATH = '/medical-screening/first-annuals';
