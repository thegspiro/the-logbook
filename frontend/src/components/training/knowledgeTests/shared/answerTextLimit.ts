const MAX_ANSWER_JSON = 20_000;

// The backend measures Python's json.dumps output, which escapes non-ASCII.
function escapedSize(character: string): number {
  if ('"\\\b\t\n\f\r'.includes(character)) return 2;
  const code = character.charCodeAt(0);
  return code < 32 || code >= 127 ? 6 * character.length : 1;
}

function stringSize(text: string): number {
  let size = 2;
  for (const character of text) size += escapedSize(character);
  return size;
}

export function fitAnswerText(text: string, otherBlanks?: Record<string, string>, blankId?: string): string {
  let budget = MAX_ANSWER_JSON - 2;
  if (otherBlanks && blankId !== undefined) {
    budget -= 2 + stringSize(blankId) + 2;
    for (const [id, value] of Object.entries(otherBlanks)) {
      if (id !== blankId) budget -= stringSize(id) + stringSize(value) + 4;
    }
  }
  let end = 0;
  for (const character of text) {
    budget -= escapedSize(character);
    if (budget < 0) break;
    end += character.length;
  }
  return text.slice(0, end);
}
