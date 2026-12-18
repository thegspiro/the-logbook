import type { ReactNode } from 'react';
import type { KnowledgeItem } from '@/types/knowledgeTest';
import { blankItem, editItem } from './builderItems';

export function TextField({
  label,
  value,
  change,
  rows,
  maxLength,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  rows?: number;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
}) {
  const props = { className: 'form-input', value, maxLength, placeholder, required };
  return (
    <label className="block">
      <span className="form-label">{label}</span>
      {rows ? (
        <textarea {...props} rows={rows} onChange={(e) => change(e.target.value)} />
      ) : (
        <input {...props} onChange={(e) => change(e.target.value)} />
      )}
    </label>
  );
}

export function NumberField({
  label,
  value,
  change,
  min,
  max,
  step = 1,
  required,
}: {
  label: string;
  value: number | null;
  change: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number | 'any';
  required?: boolean;
}) {
  return (
    <label className="block">
      <span className="form-label">{label}</span>
      <input
        type="number"
        className="form-input"
        value={value !== null && Number.isFinite(value) ? value : ''}
        min={min}
        max={max}
        step={step}
        required={required}
        onChange={(e) => change(e.target.value === '' ? null : e.target.valueAsNumber)}
      />
    </label>
  );
}

export function CheckField({
  label,
  checked,
  change,
  disabled,
}: {
  label: string;
  checked: boolean;
  change: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="form-checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />{' '}
      {label}
    </label>
  );
}

export function SelectField({
  label,
  value,
  change,
  children,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="form-label">{label}</span>
      <select className="form-input" value={value} onChange={(e) => change(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const item = items[from];
  if (item === undefined || to < 0 || to >= items.length || from === to) return [...items];
  const next = [...items];
  next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function ItemList<T>({
  title,
  singular,
  items,
  change,
  create,
  render,
  itemKey,
  max,
  ordered,
}: {
  title: string;
  singular: string;
  items: readonly T[];
  change: (items: T[]) => void;
  create: () => T;
  render: (item: T, update: (item: T) => void, index: number) => ReactNode;
  itemKey?: (item: T) => string;
  max: number;
  ordered?: boolean;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="form-label">{title}</legend>
      {items.map((item, index) => (
        <div key={itemKey?.(item) ?? index} className="border-theme-surface-border space-y-2 rounded-lg border p-3">
          {render(item, (next) => change(editItem(items, index, next)), index)}
          <div className="flex flex-wrap gap-2">
            {ordered && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={index === 0}
                  aria-label={`Move ${singular} ${index + 1} up`}
                  onClick={() => change(moveItem(items, index, index - 1))}
                >
                  Move up
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={index === items.length - 1}
                  aria-label={`Move ${singular} ${index + 1} down`}
                  onClick={() => change(moveItem(items, index, index + 1))}
                >
                  Move down
                </button>
              </>
            )}
            <button
              type="button"
              className="btn-secondary"
              aria-label={`Remove ${singular} ${index + 1}`}
              onClick={() => change(items.filter((_, i) => i !== index))}
            >
              Remove
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        className="btn-secondary"
        disabled={items.length >= max}
        onClick={() => change([...items, create()])}
      >
        Add {singular}
      </button>
    </fieldset>
  );
}

export function TextItems({
  title,
  singular,
  items,
  change,
  max,
  ordered,
}: {
  title: string;
  singular: string;
  items: KnowledgeItem[];
  change: (items: KnowledgeItem[]) => void;
  max: number;
  ordered?: boolean | undefined;
}) {
  return (
    <ItemList
      title={title}
      singular={singular}
      items={items}
      change={change}
      create={() => blankItem(singular.replace(/ /g, '_'))}
      itemKey={(item) => item.id}
      max={max}
      {...(ordered && { ordered })}
      render={(item, update, index) => (
        <TextField
          label={`${singular} ${index + 1}`}
          value={item.text}
          maxLength={1000}
          change={(text) => update({ ...item, text })}
        />
      )}
    />
  );
}

export function ItemSelect({
  label,
  value,
  change,
  items,
}: {
  label: string;
  value: string;
  change: (value: string) => void;
  items: KnowledgeItem[];
}) {
  return (
    <SelectField label={label} value={value} change={change}>
      <option value="">Choose…</option>
      {items.map(({ id, text }, i) => (
        <option key={id} value={id}>
          {text.trim() || `Untitled ${i + 1}`}
        </option>
      ))}
    </SelectField>
  );
}
