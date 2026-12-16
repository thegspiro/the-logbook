import type { ReactNode } from 'react';
import type { KnowledgeItem } from '@/types/knowledgeTest';

export function MapSelect({
  label,
  value,
  options,
  change,
  used = [],
}: {
  label: string;
  value: string;
  options: KnowledgeItem[];
  change: (value: string) => void;
  used?: string[];
}) {
  return (
    <label className="inline-flex items-center gap-2">
      <span className="sr-only">{label}</span>
      <select className="form-input w-auto max-w-full" value={value} onChange={(event) => change(event.target.value)}>
        <option value="">Choose…</option>
        {options.map((option) => (
          <option key={option.id} value={option.id} disabled={option.id !== value && used.includes(option.id)}>
            {option.text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Template({ prompt, render }: { prompt: string; render: (id: string) => ReactNode }) {
  return (
    <div className="break-words whitespace-pre-wrap">
      {prompt.split(/(\{\{\s*[A-Za-z0-9_-]{1,36}\s*\}\})/g).map((part, index) => (
        <span key={index}>{index % 2 ? render(part.slice(2, -2).trim()) : part}</span>
      ))}
    </div>
  );
}
