interface Suggestion {
  id: string;
  confidence: string;
  score: number;
}

/**
 * The suggestion safe to pick without asking: an exact name match that beats
 * the runner-up. Two catalog items with the same name tie, and choosing one of
 * them would be a guess, so a tie is left to the person, as the automatic link
 * pass leaves it.
 */
export function clearExactMatch<T extends Suggestion>(suggestions: readonly T[]): T | undefined {
  const [best, runnerUp] = suggestions;
  if (!best || best.confidence !== 'exact') return undefined;
  return runnerUp && runnerUp.score >= best.score ? undefined : best;
}
