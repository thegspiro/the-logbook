/**
 * One of the department's managed lists (sources and donors, document types),
 * kept like the title list: an entry in use is retired (kept on the records
 * that carry it, no longer offered) or merged into another, never deleted.
 */
import React, { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { getErrorMessage } from '../../../utils/errorHandling';
import { withArticle } from '../utils/historyFormat';

export interface ManagedEntry {
  id: string;
  name: string;
  is_retired: boolean;
  usage_count: number;
}

export interface ManagedListApi {
  list: () => Promise<ManagedEntry[]>;
  create: (name: string) => Promise<unknown>;
  rename: (id: string, name: string) => Promise<unknown>;
  setRetired: (id: string, retired: boolean) => Promise<unknown>;
  merge: (id: string, intoId: string) => Promise<unknown>;
}

interface ManagedListEditorProps {
  title: string;
  description: string;
  /** The singular noun, lower case: "source", "document type". */
  noun: string;
  /** What an entry is used by, singular and plural: ["item", "items"]. */
  usage: [string, string];
  api: ManagedListApi;
  /** Where an entry's own record is, when entries are records (stations). */
  recordPath?: (id: string) => string;
  /** What a merge does beyond moving uses, shown beside the merge control. */
  mergeNote?: string;
}

export const ManagedListEditor: React.FC<ManagedListEditorProps> = ({
  title,
  description,
  noun,
  usage,
  api,
  recordPath,
  mergeNote,
}) => {
  const headingId = useId();
  const [entries, setEntries] = useState<ManagedEntry[] | null>(null);
  const [name, setName] = useState('');
  const [mergeFrom, setMergeFrom] = useState('');
  const [mergeInto, setMergeInto] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    api
      .list()
      .then(setEntries)
      .catch((err: unknown) => toast.error(getErrorMessage(err, `Unable to load the ${noun} list`)));
  }, [api, noun]);

  useEffect(() => {
    load();
  }, [load]);

  const rename = async (entry: ManagedEntry, box: HTMLInputElement) => {
    const next = box.value.trim();
    if (next && next !== entry.name) {
      if (await run(() => api.rename(entry.id, next), `Could not rename this ${noun}`)) {
        toast.success('Renamed on every record that uses it');
        return;
      }
    }
    box.value = entry.name;
  };

  const run = async (action: () => Promise<unknown>, failure: string): Promise<boolean> => {
    setSaving(true);
    try {
      await action();
      load();
      return true;
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, failure));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className="card space-y-3 p-4">
      <h2 id={headingId} className="text-theme-text-primary text-lg font-semibold">
        {title}
      </h2>
      <p className="text-theme-text-secondary text-sm">{description}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          void run(async () => {
            await api.create(name.trim());
            setName('');
          }, `Could not add this ${noun}`);
        }}
      >
        <label className="min-w-0 flex-1">
          <span className="form-label">Add {withArticle(noun)}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={150} className="form-input" />
        </label>
        <button type="submit" disabled={saving || !name.trim()} className="btn-primary rounded-md px-3 py-2 text-sm">
          Add
        </button>
      </form>
      {entries && entries.length > 0 && (
        <ul className="divide-theme-surface-border divide-y text-sm">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <input
                key={entry.name}
                defaultValue={entry.name}
                aria-label={`Rename ${entry.name}`}
                maxLength={150}
                disabled={saving}
                onBlur={(e) => void rename(entry, e.target)}
                className="form-input min-w-0 flex-[1_1_12rem]"
              />
              <span className="text-theme-text-secondary text-xs">
                {entry.usage_count} {entry.usage_count === 1 ? usage[0] : usage[1]}
                {entry.is_retired ? ' · retired' : ''}
              </span>
              <span className="flex flex-wrap gap-2">
                {recordPath && (
                  <Link
                    to={recordPath(entry.id)}
                    className="btn-secondary btn-sm inline-flex items-center rounded-md"
                    aria-label={`Open record for ${entry.name}`}
                  >
                    Open record
                  </Link>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() =>
                    void run(() => api.setRetired(entry.id, !entry.is_retired), `Could not save this ${noun}`)
                  }
                  className="btn-secondary btn-sm rounded-md"
                >
                  {entry.is_retired ? 'Restore' : 'Retire'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {entries && entries.length > 1 && (
        <div className="card-secondary grid gap-2 rounded-md p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          {mergeNote && <p className="text-theme-text-secondary text-sm sm:col-span-3">{mergeNote}</p>}
          <label>
            <span className="form-label">Merge</span>
            <select
              value={mergeFrom}
              onChange={(e) => {
                setMergeFrom(e.target.value);
                if (e.target.value === mergeInto) setMergeInto('');
              }}
              className="form-input"
            >
              <option value="">Choose {withArticle(noun)}</option>
              {entries.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="form-label">Into</span>
            <select value={mergeInto} onChange={(e) => setMergeInto(e.target.value)} className="form-input">
              <option value="">Choose {withArticle(noun)}</option>
              {entries
                .filter((entry) => entry.id !== mergeFrom)
                .map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
            </select>
          </label>
          <button
            type="button"
            disabled={saving || !mergeFrom || !mergeInto}
            onClick={() =>
              void run(async () => {
                await api.merge(mergeFrom, mergeInto);
                setMergeFrom('');
                setMergeInto('');
              }, `Could not merge these ${noun}s`)
            }
            className="btn-secondary rounded-md px-3 py-2 text-sm"
          >
            Merge
          </button>
        </div>
      )}
    </section>
  );
};
