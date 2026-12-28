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
    expect(failsAnswerFormat('a{,}', 'aa')).toBe(false);
    expect(failsAnswerFormat('[]x]+', ']x')).toBe(false);
    expect(failsAnswerFormat('(?P<zip>\\d{5})', '22046')).toBe(false);
  });

  it("still checks the field editor's own formats", () => {
    expect(failsAnswerFormat('^\\d{3}-\\d{2}-\\d{4}$', '123-45-678')).toBe(true);
    expect(failsAnswerFormat('^https?://.+', 'example.org')).toBe(true);
    expect(failsAnswerFormat('^[A-Z]{2}\\d{6,8}$', 'FF123')).toBe(true);
  });

  it.each([
    ['a repeated group', '(a+)+$', `${'a'.repeat(24)}!`],
    ['many repeats over a long answer', '.*.*.*x', 'a'.repeat(5000)],
    ['a back-reference', '(a+)(a*?\\1b)', 'a'.repeat(60)],
    ['a lookahead', '(a+)(?=a*b)c', 'a'.repeat(60)],
    ['two repeats over a long answer', '.*.*x', 'a'.repeat(5000)],
    ['two repeats over a medium answer', 'a*a*b', 'a'.repeat(3000)],
    ['many optional parts', `${'a?'.repeat(27)}${'a'.repeat(27)}`, `${'a'.repeat(26)}!`],
  ])('leaves %s to the server, which has a time limit', (_what, pattern, answer) => {
    // Matching any of these here would hold up the visitor's tab.
    expect(failsAnswerFormat(pattern, answer)).toBe(false);
  });

  it('reads a doubled backslash as a backslash, not as an escape', () => {
    expect(failsAnswerFormat('C:\\\\Users\\\\[a-z]+', 'C:\\Users\\123')).toBe(true);
    expect(failsAnswerFormat('C:\\\\Users\\\\[a-z]+', 'C:\\Users\\pat')).toBe(false);
  });

  it('still checks an ordinary email format', () => {
    const email = '[^@\\s]+@[^@\\s]+\\.[^@\\s]+';
    expect(failsAnswerFormat(email, `${'a'.repeat(80)}.example.org`)).toBe(true);
    expect(failsAnswerFormat(email, `${'a'.repeat(80)}@example.org`)).toBe(false);
  });

  it('leaves an accented answer to the server, whose \\w includes accented letters', () => {
    expect(failsAnswerFormat('\\w+', 'José')).toBe(false);
  });
});
