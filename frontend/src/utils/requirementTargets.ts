/**
 * What a count-based training requirement counts toward. One place for the
 * program wizard, the program page and the requirement editor, which each
 * used to keep their own list and disagreed about the newer types.
 */

export type CountTargetField =
  'required_hours' | 'required_shifts' | 'required_calls' | 'required_transports' | 'required_refusals';

interface CountTarget {
  field: CountTargetField;
  one: string;
  many: string;
}

const COUNT_TARGETS: Record<string, CountTarget> = {
  hours: { field: 'required_hours', one: 'hour', many: 'hours' },
  shifts: { field: 'required_shifts', one: 'shift', many: 'shifts' },
  calls: { field: 'required_calls', one: 'call', many: 'calls' },
  evaluated_shifts: { field: 'required_shifts', one: 'evaluated shift', many: 'evaluated shifts' },
  evaluated_calls: { field: 'required_calls', one: 'evaluated call', many: 'evaluated calls' },
  transports: { field: 'required_transports', one: 'transport', many: 'transports' },
  refusals: { field: 'required_refusals', one: 'refusal', many: 'refusals' },
};

type TargetValues = Partial<Record<CountTargetField, string | number | null | undefined>>;

/** The number this type counts toward, with its noun to match, or null when it has none set. */
export function countTargetFor(type: string, values: TargetValues): { value: number; unit: string } | null {
  const target = COUNT_TARGETS[type];
  if (!target) return null;
  const value = Number(values[target.field] ?? 0);
  return value > 0 ? { value, unit: value === 1 ? target.one : target.many } : null;
}

/** The stored field this type counts toward, or null for a type that does not count. */
export function countTargetField(type: string): CountTargetField | null {
  return COUNT_TARGETS[type]?.field ?? null;
}

/**
 * A count-based requirement with no target never reaches 100%, so a member
 * would be held on it with no way to finish the program.
 */
export function countTargetError(type: string, name: string, values: TargetValues): string | null {
  if (!COUNT_TARGETS[type] || countTargetFor(type, values)) return null;
  return `"${name.trim()}" needs a number to count toward, or nobody can ever complete it.`;
}
