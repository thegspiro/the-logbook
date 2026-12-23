/**
 * Clipboard helper shared by pages that copy kiosk URLs and codes.
 */

/**
 * Copy text to clipboard with fallback for non-HTTPS contexts.
 *
 * Rejects when neither way worked. Say "copied" only after it resolves.
 */
export async function copyToClipboard(text: string): Promise<void> {
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // clipboard API failed (e.g. non-secure context) — fall through to fallback
    }
  }
  // Fallback: temporary textarea + execCommand
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    // Reports a refusal by returning false, not by throwing.
    if (!document.execCommand('copy')) throw new Error('The browser refused to copy');
  } finally {
    document.body.removeChild(textarea);
  }
}
