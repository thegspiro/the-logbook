import { getErrorMessage } from '../../../utils/errorHandling';

export interface SaveStep {
  /** What the step saves, as it reads in a sentence: "the details". */
  what: string;
  run: () => Promise<unknown>;
}

const inWords = (names: string[]): string =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;

/**
 * Save one record that takes several requests. When a later request fails, the
 * earlier ones are already stored, so the error says what was saved and what
 * was not rather than that nothing was.
 */
export async function saveInSteps(steps: SaveStep[], fallback: string): Promise<void> {
  const saved: string[] = [];
  for (const [index, step] of steps.entries()) {
    try {
      await step.run();
    } catch (err: unknown) {
      const reason = getErrorMessage(err, fallback);
      if (saved.length === 0) throw new Error(reason, { cause: err });
      const missing = steps.slice(index).map((s) => s.what);
      throw new Error(`Saved ${inWords(saved)}, but not ${inWords(missing)}: ${reason}`, { cause: err });
    }
    saved.push(step.what);
  }
}
