/**
 * A `tel:` link for a phone number typed as text.
 *
 * Numbers here are free text and often carry an extension ("555-0142 ext. 3").
 * Stripped to digits alone the extension became part of the number and rang
 * somebody else; left as typed, some phones dial nothing. The number goes in as
 * digits, and an extension follows commas, which phones dial after a pause.
 */
const EXTENSION = /(?:extension|ext\.?|x|#)\s*(\d+)\s*$/i;

export const phoneHref = (phone: string): string => {
  const extension = EXTENSION.exec(phone);
  const main = extension ? phone.slice(0, extension.index) : phone;
  // Digits, and the plus only where it means a country code.
  const digits = main.replace(/\D/g, '');
  const plus = main.trim().startsWith('+') ? '+' : '';
  return `tel:${plus}${digits}${extension ? `,,${extension[1] ?? ''}` : ''}`;
};
