/**
 * Whether a form answer breaks its question's validation pattern, checked in
 * the browser before the form is sent.
 *
 * The server decides (`re.fullmatch` in FormsService.sanitize_submission), so
 * this reports only what the server is sure to refuse. A wrong "no" here would
 * leave somebody unable to send a form the department would have accepted.
 */

export const ANSWER_FORMAT_MESSAGE = "Doesn't match the required format";

/**
 * Syntax JavaScript accepts but reads differently from Python: any letter
 * escape outside the shared list (`\A`, `\Z`, `\N{...}` and `\U...` are plain
 * letters here), `{,3}` or `{,}` (literal text here) and a class that opens with
 * its own closing bracket, `[]x]`.
 */
const READ_DIFFERENTLY = /(?:^|[^\\])(?:\\\\)*\\(?![bBdDsSwWfnrtvxu])[A-Za-z]|\{,[\d}]|\[\^?\]/;

/**
 * Backtracking steps one answer may risk. About a millisecond of matching, since
 * submitting checks every question in one go and a form has no limit on them.
 */
const MAX_STEPS = 1e6;

/**
 * Whether matching could take long enough to freeze the page. A match here has
 * no time limit; the server's has. A repeated group can take exponential time,
 * and a back-reference or lookaround adds work not counted here. Otherwise each
 * open repeat multiplies the worst case by the answer's length and each `?` by
 * two. Overestimates, which only leaves more to the server.
 */
function mayRunLong(pattern: string, answer: string): boolean {
  if (/\)[*+{]|\(\?<?[=!]|\\[1-9]/.test(pattern)) return true;
  const repeats = pattern.match(/[*+]|\{\d*,\d*\}/g)?.length ?? 0;
  const optionals = pattern.match(/\?/g)?.length ?? 0;
  return answer.length ** repeats * 2 ** optionals > MAX_STEPS;
}

/** Printable ASCII, tabs and line breaks. */
const PLAIN_TEXT = /^[\t\n\r\x20-\x7e]*$/;

export function failsAnswerFormat(pattern: string | null | undefined, answer: string): boolean {
  if (!pattern || !answer.trim()) return false;
  // Python's \w and \d take accented letters and other scripts' digits, and
  // JavaScript's do not: "José" matches \w+ on the server only.
  if (READ_DIFFERENTLY.test(pattern) || !PLAIN_TEXT.test(answer)) return false;
  if (mayRunLong(pattern, answer)) return false;
  try {
    // The whole answer, untrimmed, because it is sent as typed.
    return !new RegExp(`^(?:${pattern})$`).test(answer);
  } catch {
    // Syntax only the server has, such as (?P<name>...).
    return false;
  }
}
