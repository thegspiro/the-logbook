/**
 * Picks the item for a kit line that names none: a category-only line, or one
 * whose item was deleted. Limited to the line's category when it has one.
 */

import React, { useMemo, useState } from 'react';
import type { KitIssuePlanLine, KitProductOption } from '../types';

interface KitLinePickerProps {
  line: KitIssuePlanLine;
  products: KitProductOption[];
  value: string;
  onChange: (itemId: string) => void;
  onReload: () => void;
}

export const KitLinePicker: React.FC<KitLinePickerProps> = ({ line, products, value, onChange, onReload }) => {
  const [search, setSearch] = useState('');
  const id = `issue-pick-${line.line_id}`;

  const offered = useMemo(
    () => products.filter((p) => !line.category_id || p.category_id === line.category_id),
    [products, line.category_id]
  );
  const term = search.trim().toLowerCase();
  // The picked item stays listed whatever is typed, so the select never shows
  // a blank for a choice that is still going to be issued.
  const shown = offered.filter(
    (p) => !term || p.name.toLowerCase().includes(term) || p.variants.some((v) => v.item_id === value)
  );

  if (offered.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-theme-text-muted text-xs">
          {products.length === 0
            ? 'The items to pick from could not be loaded.'
            : 'No items in the catalog fit this line. Add one, or edit the kit.'}
        </p>
        <button type="button" className="btn-secondary btn-sm" onClick={onReload}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {offered.length > 10 && (
        <input
          type="search"
          aria-label={`Search items for ${line.item_name}`}
          placeholder="Search items…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="form-input text-sm"
        />
      )}
      <div>
        <label htmlFor={id} className="text-theme-text-muted mb-0.5 block text-xs">
          Item for {line.item_name}
        </label>
        <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className="form-input text-sm">
          <option value="">{line.optional ? 'Leave this line out' : 'Choose an item…'}</option>
          {shown.map((product) => (
            <optgroup key={product.key} label={product.name}>
              {product.variants.map((variant) => (
                <option key={variant.item_id} value={variant.item_id}>
                  {product.variants.length > 1 ? `${product.name}, ${variant.label}` : product.name} (
                  {variant.available} on hand)
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p className="text-theme-text-muted mt-1 text-xs">
          {line.optional
            ? 'This line names no item. Choose one, or leave it out.'
            : 'This line names no item. Choose one before issuing the kit.'}
        </p>
      </div>
    </div>
  );
};
