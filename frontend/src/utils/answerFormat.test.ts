import { describe, it, expect } from 'vitest';
import { failsAnswerFormat } from './answerFormat';

describe('failsAnswerFormat', () => {
  it('matches the whole answer, as typed', () => {
    expect(failsAnswerFormat('\\d{5}', '22046')).toBe(false);
    expect(failsAnswerFormat('\\d{5}', '22046abc')).toBe(true);
    expect(failsAnswerFormat('\\d{5}', '22046 ')).toBe(true);
    expect(failsAnswerFormat('cat|dog', 'catalog')).toBe(true);
  });

  it('accepts a pattern already anchored with ^ and $', () => {
    expect(failsAnswerFormat('^\\d{5}(-\\d{4})?$', '22046-1234')).toBe(false);
    expect(failsAnswerFormat('^\\d{5}(-\\d{4})?$', '2204')).toBe(true);
  });

  it('has nothing to check without a pattern or an answer', () => {
    expect(failsAnswerFormat(null, 'anything')).toBe(false);
    expect(failsAnswerFormat(undefined, 'anything')).toBe(false);
    expect(failsAnswerFormat('\\d{5}', '')).toBe(false);
    expect(failsAnswerFormat('\\d{5}', '   ')).toBe(false);
  });

  it('leaves a pattern this browser reads differently from the server to the server', () => {
    // Each of these is accepted by the server's re.fullmatch.
    expect(failsAnswerFormat('\\A\\d{5}\\Z', '22046')).toBe(false);
    expect(failsAnswerFormat('\\N{LATIN CAPITAL LETTER A}+', 'A')).toBe(false);
    expect(failsAnswerFormat('\\U00000041+', 'A')).toBe(false);
    expect(failsAnswerFormat('a{,3}', 'aa')).toBe(false);
    expect(failsAnswerFormat('[]x]+', ']x')).toBe(false);
    expect(failsAnswerFormat('(?P<zip>\\d{5})', '22046')).toBe(false);
  });

  it('leaves an accented answer to the server, whose \\w includes accented letters', () => {
    expect(failsAnswerFormat('\\w+', 'José')).toBe(false);
  });
});
