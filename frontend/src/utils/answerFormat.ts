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
 * letters here), `{,3}` (literal text here) and a class that opens with its own
 * closing bracket, `[]x]`.
 */
const READ_DIFFERENTLY = /\\(?![bBdDsSwWfnrtvxu])[A-Za-z]|\{,\d|\[\^?\]/;

/** Printable ASCII, tabs and line breaks. */
const PLAIN_TEXT = /^[\t\n\r\x20-\x7e]*$/;

export function failsAnswerFormat(pattern: string | null | undefined, answer: string): boolean {
  if (!pattern || !answer.trim()) return false;
  // Python's \w and \d take accented letters and other scripts' digits, and
  // JavaScript's do not: "José" matches \w+ on the server only.
  if (READ_DIFFERENTLY.test(pattern) || !PLAIN_TEXT.test(answer)) return false;
  try {
    // The whole answer, untrimmed, because it is sent as typed.
    return !new RegExp(`^(?:${pattern})$`).test(answer);
  } catch {
    // Syntax only the server has, such as (?P<name>...).
    return false;
  }
}
