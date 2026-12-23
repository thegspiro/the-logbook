/** A stored status, condition or custody word as it reads on screen: "in_maintenance" → "In maintenance". */
export function inventoryWord(code: string | null | undefined): string {
  const words = (code ?? '').replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
