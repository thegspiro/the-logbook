import React, { useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ScrollCueRow } from '../ux/ScrollCueRow';
import { ADMIN_TAB_ROW, adminTabLook } from './adminTabStyles';

/**
 * An administration page's top row of tabs: a hub's areas, or the sections of
 * a page with one level of them. Drawn inside an `AdminHubNavCard`, whose line
 * beneath the row says what the open tab holds and previews the others.
 *
 * From sm up the row wraps rather than scrolling, so every section is on
 * screen at once; a phone scrolls it sideways with a cue at whichever edge has
 * more.
 *
 * It is a tablist with roving focus. A tab's accessible name is its label
 * alone; the description and count are its accessible description, so a screen
 * reader announces "Payments, tab, selected" before the detail, and the name
 * stays what the officer would say out loud. A panel should be labelled by
 * `${idPrefix}-tab-${id}-label`.
 */

export interface AdminHubCardTab<K extends string = string> {
  id: K;
  label: string;
  description: string;
  icon: LucideIcon;
  /** Nothing is drawn for 0. Open attention items, unless `countLabel` says otherwise. */
  count?: number | undefined;
  /**
   * What `count` counts ("applicants"), when it is a plain total and not work
   * waiting. The badge is then neutral rather than red.
   */
  countLabel?: string | undefined;
}

interface AdminHubCardTabsProps<K extends string> {
  tabs: AdminHubCardTab<K>[];
  activeTab: K;
  onTabChange: (tab: K) => void;
  /** Names the tablist ("Training admin areas"). */
  label: string;
  /** Prefix for element ids, unique on the page. */
  idPrefix: string;
}

export function AdminHubCardTabs<K extends string>({
  tabs,
  activeTab,
  onTabChange,
  label,
  idPrefix,
}: AdminHubCardTabsProps<K>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const ids = tabs.map((tab) => tab.id);

  /**
   * `focusedId` is the tab the keystroke came from, not the selected one:
   * browser back/forward changes the selection without moving focus, and
   * stepping from the selection would skip the tab the user was actually on.
   */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, focusedId: K) => {
    const focusedIndex = ids.indexOf(focusedId);
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (focusedIndex + 1) % ids.length;
    if (event.key === 'ArrowLeft') nextIndex = (focusedIndex - 1 + ids.length) % ids.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = ids.length - 1;
    if (nextIndex === undefined) return;

    event.preventDefault();
    const nextId = ids[nextIndex];
    if (nextId === undefined) return;
    onTabChange(nextId);
    refs.current[nextId]?.focus();
  };

  return (
    <ScrollCueRow
      className={ADMIN_TAB_ROW}
      role="tablist"
      aria-label={label}
      revealKey={activeTab}
      data-mobile-scroll-region
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const isActive = tab.id === activeTab;
        const count = tab.count ?? 0;
        // Ids follow `${idPrefix}-tab-${id}` / `${idPrefix}-panel-${id}`; the
        // caller renders the panel under the second.
        const tabId = `${idPrefix}-tab-${tab.id}`;
        return (
          // The button holds the icon and label and nothing else; the count
          // sits beside it. Visible text inside a control that is not in its
          // name fails WCAG 2.5.3 (Label in Name). The button's ::after spans
          // the wrapper, so the count still takes the tap. Its visibility is
          // its own, not inherited: AdminHubFrame draws these tabs invisible
          // until its first summary settles, and WebKit left the
          // pseudo-element hidden after they became visible again.
          <div
            key={tab.id}
            role="presentation"
            data-hub-label={tab.label}
            data-hub-hint={tab.description}
            className={`focus-within:ring-theme-focus-ring relative focus-within:ring-2 focus-within:ring-inset ${adminTabLook(isActive)}`}
          >
            <button
              id={tabId}
              ref={(element) => {
                refs.current[tab.id] = element;
              }}
              type="button"
              role="tab"
              aria-selected={isActive}
              // Only the open tab's panel is in the document, and
              // `aria-controls` naming an absent id is worse than naming none.
              aria-controls={isActive ? `${idPrefix}-panel-${tab.id}` : undefined}
              aria-labelledby={`${tabId}-label`}
              aria-describedby={`${tabId}-description`}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onTabChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, tab.id)}
              className="touch:min-h-11 flex items-center gap-2 px-3 py-2.5 text-sm font-semibold whitespace-nowrap after:visible after:absolute after:inset-0 focus:outline-hidden"
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span id={`${tabId}-label`}>{tab.label}</span>
            </button>
            {count > 0 && (
              <span
                aria-hidden="true"
                className={`pointer-events-none mr-3 -ml-1 inline-flex min-w-6 items-center justify-center rounded-full px-1.5 py-0.5 text-xs leading-none font-semibold ${
                  tab.countLabel ? 'bg-theme-surface-hover text-theme-text-primary' : 'bg-red-800 text-white'
                }`}
              >
                {count}
              </span>
            )}
            <span id={`${tabId}-description`} hidden>
              {tab.description}
              {count > 0 && `. ${count} ${tab.countLabel ?? 'need attention'}`}
            </span>
          </div>
        );
      })}
    </ScrollCueRow>
  );
}

export default AdminHubCardTabs;
