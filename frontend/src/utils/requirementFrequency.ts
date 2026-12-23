import { REQUIREMENT_FREQUENCY_LABELS } from '../constants/enums';

/** How often a requirement recurs, in the requirement form's own words. */
export const requirementFrequencyLabel = (frequency: string): string =>
  REQUIREMENT_FREQUENCY_LABELS[frequency] ?? frequency.replace(/_/g, ' ');
