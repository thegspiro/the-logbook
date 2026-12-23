/**
 * Browsers leave out `crypto.randomUUID` on a plain-HTTP address, which is how
 * a department on its own network often reaches the app. Receiving stock,
 * submitting an equipment check and saving a checklist all call it, so there
 * each one failed before sending anything. `getRandomValues` is available on
 * every page, so the missing function is supplied from it.
 */
export function installRandomUuid(target: Crypto = crypto): void {
  if (typeof target.randomUUID === 'function') return;
  Object.defineProperty(target, 'randomUUID', {
    configurable: true,
    value: () => {
      const bytes = target.getRandomValues(new Uint8Array(16));
      bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
      bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
      const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    },
  });
}
