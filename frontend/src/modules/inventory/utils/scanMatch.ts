import type { ScanLookupResult } from '../../../services/eventServices';

/** Case and a UPC's leading zeros differ between what a scanner emits and what was typed in. */
function normalizeCode(value: string | null | undefined): string {
  const code = (value ?? '').trim().toUpperCase();
  return /^\d+$/.test(code) ? code.replace(/^0+(?=\d)/, '') : code;
}

/**
 * The result whose own barcode, serial number or asset tag IS the code.
 *
 * The lookup also returns items that merely contain it, so taking the first
 * result let a scan of "123" stand for the item labelled "1234".
 */
export function exactCodeMatch(code: string, results: ScanLookupResult[]): ScanLookupResult | null {
  const wanted = normalizeCode(code);
  if (!wanted) return null;
  return (
    results.find((r) => {
      const codes = [r.item.barcode, r.item.serial_number, r.item.asset_tag];
      if (['barcode', 'serial_number', 'asset_tag'].includes(r.matched_field)) codes.push(r.matched_value);
      return codes.some((value) => normalizeCode(value) === wanted);
    }) ?? null
  );
}
