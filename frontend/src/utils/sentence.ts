/**
 * End a piece of text as a sentence, so another sentence can follow it.
 *
 * Server refusals are written as bare phrases ("Cannot update a voided test")
 * and are often shown with a sentence of the screen's own after them; spliced
 * in as they are, the two run together into one ungrammatical line.
 */
export function asSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '' || /[.!?…]["'”’)]?$/.test(trimmed)) return trimmed;
  return `${trimmed}.`;
}
