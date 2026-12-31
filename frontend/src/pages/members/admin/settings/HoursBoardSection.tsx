/**
 * Hours Board — the page every member can open that shows each member's
 * hours and calls for the year (or half, quarter or month), for year-end
 * awards (owner decisions 2026-12-16).
 *
 * Writes its own endpoint (`PUT /hours-board/settings`) with the whole section
 * every time, like Suspension, so two screens showing it cannot revert each
 * other's other keys. The server refuses a nameless list, so a new list is
 * saved as "Untitled list" until it has a name, and a saved list whose name
 * box is emptied keeps its stored name. Everything else on the screen still
 * saves meanwhile: holding the whole section back would let the switch move
 * on screen while the board stayed on. A new list is not left out instead:
 * a board whose only list was dropped would fall back to everyone's list,
 * open to every member, over the leadership list the officer was setting up.
 */

import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { hoursBoardService } from '../../../../services/api';
import { SettingsPanelHead } from '../../../../components/settings/SettingsPanelHead';
import { SettingsToggle as Toggle } from '../../../../components/settings/SettingsToggle';
import { useConfirm } from '../../../../contexts/ConfirmContext';
import { useHoursBoardNavStore } from '../../../../hooks/useHoursBoardNav';
import { useAuthStore } from '../../../../stores/authStore';
import { newRequestId } from '../../../../utils/requestId';
import { MEMBER_CLASS_LABELS, type MemberClass } from '../../../../constants/enums';
import {
  DEFAULT_HOURS_BOARD_SETTINGS,
  HOURS_BOARD_COLUMN_LABELS,
  HOURS_BOARD_COLUMNS,
  type HoursBoardColumn,
  type HoursBoardList,
  type HoursBoardOptions,
  type HoursBoardSettings,
} from '../../../../types/hoursBoard';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const PERIODS: { value: HoursBoardSettings['period']; label: string }[] = [
  { value: 'year', label: 'A year' },
  { value: 'half_year', label: 'Half a year' },
  { value: 'quarter', label: 'A quarter' },
  { value: 'month', label: 'A month' },
];

const STYLES: { value: HoursBoardSettings['ranking_style']; label: string }[] = [
  { value: 'medals', label: 'Medals for the top three' },
  { value: 'numbers', label: 'Numbers only' },
  { value: 'table', label: 'No places, just the table' },
];

const EVERYONE_LIST: HoursBoardList = {
  id: 'all',
  name: 'All Members',
  visibility: 'members',
  member_classes: [],
  ranks: [],
  position_ids: [],
};

const newList = (): HoursBoardList => ({
  // Not crypto.randomUUID: it is missing over plain HTTP on a station LAN.
  id: newRequestId(),
  name: '',
  // Leadership until the officer opens it up: a new list is saved at once, and
  // a list with no filters open to every member would publish everyone's
  // figures on a board the department had kept to leadership.
  visibility: 'leadership',
  member_classes: [],
  ranks: [],
  position_ids: [],
});

const toggle = (list: string[], item: string): string[] =>
  list.includes(item) ? list.filter((v) => v !== item) : [...list, item];

interface ChoiceGroupProps {
  legend: string;
  items: { value: string; label: string }[];
  chosen: string[];
  onToggle: (value: string) => void;
  /** How to name a chosen value the department no longer offers. */
  missingLabel: (value: string) => string;
}

const ChoiceGroup: React.FC<ChoiceGroupProps> = ({ legend, items, chosen, onToggle, missingLabel }) => {
  // A rank or position deleted after the list was saved still filters it (to
  // nobody), so it stays listed here, ticked, where it can be unticked.
  const offered = new Set(items.map((item) => item.value));
  const shown = [
    ...items,
    ...chosen.filter((value) => !offered.has(value)).map((value) => ({ value, label: missingLabel(value) })),
  ];
  return (
    <fieldset className="min-w-0">
      <legend className="form-label">
        {legend}
        <span className="text-theme-text-muted ml-1 font-normal">
          {chosen.length === 0 ? '· any' : `· ${chosen.length} chosen`}
        </span>
      </legend>
      {shown.length === 0 ? (
        <p className="text-theme-text-muted text-sm">None set up yet.</p>
      ) : (
        <div className="border-theme-surface-border max-h-44 overflow-y-auto rounded-md border p-2">
          {shown.map((item) => (
            <label
              key={item.value}
              className="text-theme-text-secondary touch:min-h-11 flex items-center gap-2 text-sm"
            >
              <input
                type="checkbox"
                className="form-checkbox"
                checked={chosen.includes(item.value)}
                onChange={() => onToggle(item.value)}
              />
              {item.label}
            </label>
          ))}
        </div>
      )}
    </fieldset>
  );
};

const hasUnnamedList = (value: HoursBoardSettings): boolean => value.lists.some((entry) => !entry.name.trim());

const UNTITLED_LIST_NAME = 'Untitled list';

/** What may be sent: an emptied name kept as stored, or a placeholder. */
const savable = (value: HoursBoardSettings, stored: HoursBoardSettings): HoursBoardSettings => {
  const storedNames = new Map(stored.lists.map((entry) => [entry.id, entry.name]));
  return {
    ...value,
    lists: value.lists.map((entry) =>
      entry.name.trim() ? entry : { ...entry, name: storedNames.get(entry.id) || UNTITLED_LIST_NAME }
    ),
  };
};

interface Props {
  /** The page's autosave; see ContactVisibilitySection for why it is not our own. */
  save: (saver: () => Promise<unknown>) => void;
  saveDebounced: (key: string, saver: () => Promise<unknown>) => void;
}

const HoursBoardSection: React.FC<Props> = ({ save, saveDebounced }) => {
  const idBase = useId();
  const { confirm } = useConfirm();
  const [settings, setSettings] = useState<HoursBoardSettings>(DEFAULT_HOURS_BOARD_SETTINGS);
  const [options, setOptions] = useState<HoursBoardOptions | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const ref = useRef<HoursBoardSettings>(DEFAULT_HOURS_BOARD_SETTINGS);
  const storedRef = useRef<HoursBoardSettings>(DEFAULT_HOURS_BOARD_SETTINGS);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    void (async () => {
      try {
        const [loaded, choices] = await Promise.all([hoursBoardService.getSettings(), hoursBoardService.getOptions()]);
        if (cancelled) return;
        const merged = { ...DEFAULT_HOURS_BOARD_SETTINGS, ...loaded };
        // A board with no lists shows one list of every member, open to
        // everyone (EVERYONE in hours_board_service). Shown here as that list,
        // so adding a first list adds to it rather than replacing it and
        // taking the board away from the members who could see it.
        if (merged.lists.length === 0) merged.lists = [{ ...EVERYONE_LIST }];
        ref.current = merged;
        storedRef.current = merged;
        setSettings(merged);
        setOptions(choices);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const unnamed = hasUnnamedList(settings);

  const update = (patch: Partial<HoursBoardSettings>, debounceKey?: string) => {
    const next = { ...ref.current, ...patch };
    ref.current = next;
    setSettings(next);
    // Read at fire time, so a debounced write persists the latest value, and
    // filtered then too, since a list may have been added or emptied after
    // this write was queued.
    const write = async () => {
      const saved = await hoursBoardService.updateSettings(savable(ref.current, storedRef.current));
      storedRef.current = saved;
      // The menu offers the board only while it is on; ask again so this
      // officer's own menu follows the switch without a reload.
      const userId = useAuthStore.getState().user?.id;
      if (userId) void useHoursBoardNavStore.getState().load(userId, true);
      return saved;
    };
    if (debounceKey) saveDebounced(debounceKey, write);
    else save(write);
  };

  const updateList = (id: string, patch: Partial<HoursBoardList>, debounceKey?: string) => {
    update(
      { lists: ref.current.lists.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)) },
      debounceKey
    );
  };

  const moveList = (index: number, by: -1 | 1) => {
    const lists = [...ref.current.lists];
    const target = index + by;
    const moving = lists[index];
    const other = lists[target];
    if (!moving || !other) return;
    lists[index] = other;
    lists[target] = moving;
    update({ lists });
  };

  const removeList = async (entry: HoursBoardList) => {
    const ok = await confirm({
      title: 'Remove this list?',
      message: `“${entry.name || 'Untitled list'}” will no longer appear on the board. Members' hours are not affected.`,
      confirmLabel: 'Remove list',
      cancelLabel: 'Keep it',
    });
    if (ok) update({ lists: ref.current.lists.filter((other) => other.id !== entry.id) });
  };

  const toggleColumn = (column: HoursBoardColumn) => {
    const columns = ref.current.columns.includes(column)
      ? ref.current.columns.filter((c) => c !== column)
      : HOURS_BOARD_COLUMNS.filter((c) => c === column || ref.current.columns.includes(c));
    if (columns.length === 0) return;
    update({ columns });
  };

  const head = (
    <SettingsPanelHead
      title="Hours Board"
      description="A page every member can open that shows each member's hours and calls for the year. Useful for year-end awards."
    />
  );

  if (failed) {
    return (
      <div>
        {head}
        <div className="alert-warning flex flex-wrap items-center gap-2 text-sm" role="alert">
          <span className="min-w-0 flex-1">
            These settings did not load. Retry to see what your department has chosen.
          </span>
          <button
            type="button"
            className="mobile-touch-target px-2 font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const rankItems = (options?.ranks ?? []).map((r) => ({ value: r.code, label: r.name }));
  const positionItems = (options?.positions ?? []).map((p) => ({ value: p.id, label: p.name }));
  const classItems = (options?.member_classes ?? []).map((c) => ({
    value: c,
    label: c in MEMBER_CLASS_LABELS ? MEMBER_CLASS_LABELS[c as MemberClass] : c,
  }));
  const rowClass = 'border-theme-surface-border border-b py-4 last:border-b-0';

  return (
    <div aria-busy={loading}>
      {head}

      <div className={`${rowClass} flex items-center justify-between gap-4`}>
        <div className="min-w-0">
          <p className="text-theme-text-primary text-sm font-medium">Show the board</p>
          <p className="text-theme-text-muted text-xs">Adds &ldquo;Hours Board&rdquo; to the menu for every member.</p>
        </div>
        <Toggle
          label="Show the board"
          checked={settings.enabled}
          disabled={loading}
          onChange={() => update({ enabled: !ref.current.enabled })}
        />
      </div>

      <fieldset className={rowClass} disabled={loading}>
        <legend className="text-theme-text-primary text-sm font-medium">Time frame</legend>
        <p className="text-theme-text-muted mb-3 text-xs">
          When your award year starts, and how much of it the board shows at a time. Members can step back through
          earlier periods.
        </p>
        <div className="form-grid-3">
          <div>
            <label className="form-label" htmlFor={`${idBase}-month`}>
              Year starts in
            </label>
            <select
              id={`${idBase}-month`}
              className="form-input"
              value={settings.period_start_month}
              onChange={(e) => update({ period_start_month: Number(e.target.value) })}
            >
              {MONTHS.map((month, index) => (
                <option key={month} value={index + 1}>
                  {month}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor={`${idBase}-day`}>
              On day
            </label>
            <select
              id={`${idBase}-day`}
              className="form-input"
              value={settings.period_start_day}
              onChange={(e) => update({ period_start_day: Number(e.target.value) })}
            >
              {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="form-label" htmlFor={`${idBase}-period`}>
              Each board covers
            </label>
            <select
              id={`${idBase}-period`}
              className="form-input"
              value={settings.period}
              onChange={(e) => update({ period: e.target.value as HoursBoardSettings['period'] })}
            >
              {PERIODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </fieldset>

      <fieldset className={rowClass} disabled={loading}>
        <legend className="text-theme-text-primary text-sm font-medium">Columns</legend>
        <p className="text-theme-text-muted mb-2 text-xs">
          Total hours adds up the shift, training and admin hours you show. Hours worked for other agencies are shown on
          their own and never added in.
        </p>
        <div className="grid gap-x-4 sm:grid-cols-2">
          {HOURS_BOARD_COLUMNS.map((column) => (
            <label key={column} className="text-theme-text-secondary touch:min-h-11 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="form-checkbox"
                checked={settings.columns.includes(column)}
                disabled={settings.columns.length === 1 && settings.columns.includes(column)}
                onChange={() => toggleColumn(column)}
              />
              {HOURS_BOARD_COLUMN_LABELS[column]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className={rowClass} disabled={loading}>
        <legend className="text-theme-text-primary text-sm font-medium">Order</legend>
        <div className="form-grid-3 mt-2">
          <div>
            <label className="form-label" htmlFor={`${idBase}-order`}>
              List members
            </label>
            <select
              id={`${idBase}-order`}
              className="form-input"
              value={settings.order}
              onChange={(e) => update({ order: e.target.value as HoursBoardSettings['order'] })}
            >
              <option value="ranked">Highest first</option>
              <option value="alphabetical">Alphabetically</option>
            </select>
          </div>
          {settings.order === 'ranked' && (
            <>
              <div>
                <label className="form-label" htmlFor={`${idBase}-rank-by`}>
                  Ranked by
                </label>
                <select
                  id={`${idBase}-rank-by`}
                  className="form-input"
                  value={settings.columns.includes(settings.rank_by) ? settings.rank_by : (settings.columns[0] ?? '')}
                  onChange={(e) => update({ rank_by: e.target.value as HoursBoardColumn })}
                >
                  {settings.columns.map((column) => (
                    <option key={column} value={column}>
                      {HOURS_BOARD_COLUMN_LABELS[column]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label" htmlFor={`${idBase}-style`}>
                  Places
                </label>
                <select
                  id={`${idBase}-style`}
                  className="form-input"
                  value={settings.ranking_style}
                  onChange={(e) => update({ ranking_style: e.target.value as HoursBoardSettings['ranking_style'] })}
                >
                  {STYLES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}
        </div>
      </fieldset>

      <div className={`${rowClass} flex items-center justify-between gap-4`}>
        <div className="min-w-0">
          <p className="text-theme-text-primary text-sm font-medium">Include members who have left</p>
          <p className="text-theme-text-muted text-xs">
            Shows members who resigned, were dropped or have died, marked as former members, when they have hours or
            calls in the period.
          </p>
        </div>
        <Toggle
          label="Include members who have left"
          checked={settings.include_former_members}
          disabled={loading}
          onChange={() => update({ include_former_members: !ref.current.include_former_members })}
        />
      </div>

      <div className="py-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-theme-text-primary text-sm font-medium">Lists</h3>
            <p className="text-theme-text-muted text-xs">
              Each list is a tab on the board. Leave a filter empty to include everyone; a member must match every
              filter you narrow. Remove every list and the board shows one list of all members, open to everyone.
            </p>
          </div>
          <button
            type="button"
            className="btn-primary flex items-center gap-1.5 px-3 text-sm"
            disabled={loading || settings.lists.length >= 20}
            onClick={() => update({ lists: [...ref.current.lists, newList()] })}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add list
          </button>
        </div>
        {unnamed && (
          <p className="alert-warning mt-3 text-sm" role="status">
            A list without a name is saved as &ldquo;{UNTITLED_LIST_NAME}&rdquo; until you give it one.
          </p>
        )}
        <ul className="mt-3 space-y-3">
          {settings.lists.map((entry, index) => {
            const nameId = `${idBase}-list-${entry.id}`;
            return (
              <li key={entry.id} className="border-theme-surface-border rounded-lg border p-3">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <label className="form-label" htmlFor={nameId}>
                      List name
                    </label>
                    <input
                      id={nameId}
                      className="form-input"
                      maxLength={100}
                      value={entry.name}
                      placeholder="e.g. Officers"
                      onChange={(e) => updateList(entry.id, { name: e.target.value }, `hours-board-name-${entry.id}`)}
                    />
                  </div>
                  <div className="basis-48">
                    <label className="form-label" htmlFor={`${nameId}-visibility`}>
                      Who can see it
                    </label>
                    <select
                      id={`${nameId}-visibility`}
                      className="form-input"
                      value={entry.visibility}
                      onChange={(e) =>
                        updateList(entry.id, { visibility: e.target.value as HoursBoardList['visibility'] })
                      }
                    >
                      <option value="members">Every member</option>
                      <option value="leadership">Leadership only</option>
                    </select>
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Move ${entry.name || 'list'} up`}
                      disabled={index === 0}
                      onClick={() => moveList(index, -1)}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Move ${entry.name || 'list'} down`}
                      disabled={index === settings.lists.length - 1}
                      onClick={() => moveList(index, 1)}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="btn-icon"
                      aria-label={`Remove ${entry.name || 'list'}`}
                      onClick={() => void removeList(entry)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <p className="text-theme-text-muted mt-1 text-xs">
                  Leadership means members who manage settings or the roster, or who can run reports.
                </p>
                <div className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3">
                  <ChoiceGroup
                    legend="Member class"
                    items={classItems}
                    chosen={entry.member_classes}
                    missingLabel={(v) => v}
                    onToggle={(v) => updateList(entry.id, { member_classes: toggle(entry.member_classes, v) })}
                  />
                  <ChoiceGroup
                    legend="Rank"
                    items={rankItems}
                    chosen={entry.ranks}
                    missingLabel={(v) => `${v} (no longer offered)`}
                    onToggle={(v) => updateList(entry.id, { ranks: toggle(entry.ranks, v) })}
                  />
                  <ChoiceGroup
                    legend="Position"
                    items={positionItems}
                    chosen={entry.position_ids}
                    missingLabel={() => 'A position that was removed'}
                    onToggle={(v) => updateList(entry.id, { position_ids: toggle(entry.position_ids, v) })}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
};

export default HoursBoardSection;
