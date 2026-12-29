/**
 * Shared shell for a multi-section settings screen.
 *
 * Nine screens across the product call themselves "settings", and before this
 * component owned the chrome they rendered with five navigation idioms, four
 * container widths and an accent colour (violet) that is declared in no theme.
 * Everything here exists so a new settings screen inherits one answer instead
 * of inventing a fifth.
 *
 * The shell is two levels. Sections run across the top: on an administration
 * screen as the tabs every admin page has, with a line describing the open one,
 * and on a member's own settings as a segmented pill row;
 * a section's own sub-pages take a left rail beneath it. A section with no
 * sub-pages drops the rail entirely and the panel runs full width — the rail is
 * never rendered empty, and no screen ever carries two stacked horizontal
 * strips. Both levels reuse an active treatment the app already has, so neither
 * is new to a member: blue-muted for the selected section, the 3px red marker
 * for the selected sub-page.
 *
 * The shell renders the page container and the title block, so a caller
 * supplies the section list, the active keys, and the active panel's content.
 */

import React, { Fragment, useEffect, useId, useRef } from 'react';
import { Settings as SettingsIcon, ArrowLeft } from 'lucide-react';
import SaveStatusPill, { type SaveState } from './SaveStatusPill';
import { Breadcrumbs, type BreadcrumbItem } from '../ux/Breadcrumbs';
import { AdminPageHeader } from '../admin/AdminPageHeader';
import AdminHubNavCard from '../admin/AdminHubNavCard';
import { ADMIN_PAGE_ROW_BAND, ADMIN_TAB_ROW, adminPagePill, adminTabLook } from '../admin/adminTabStyles';
import { ScrollCueRow } from '../ux/ScrollCueRow';

export interface SettingsSubPage<K extends string = string> {
  key: K;
  label: string;
  /** One line under the label; hidden below md, where the rail is a strip. */
  hint?: string;
}

export interface SettingsSection<K extends string = string, S extends string = string> {
  key: K;
  label: string;
  icon: React.ElementType;
  /**
   * One line describing the section. Rendered as the page subtitle when this
   * section is active, so it is still the caller's one-line summary — it just
   * no longer sits in a sidebar that this shell does not have.
   */
  description: string;
  /**
   * The section's own pages. Omitted or empty means the section has no second
   * level, and the rail is not rendered for it.
   */
  subPages?: SettingsSubPage<S>[];
  /** Names the rail of sub-pages; "<label> pages" when left out. */
  subPagesLabel?: string;
}

interface SettingsLayoutProps<K extends string, S extends string> {
  sections: SettingsSection<K, S>[];
  activeSection: K;
  onSectionChange: (key: K) => void;
  /** Null when the active section has no sub-pages. */
  activeSubPage?: S | null;
  onSubPageChange?: (key: S) => void;
  /**
   * aria-label for the section nav landmark. Names the page ("Election
   * settings sections") so a screen reader announces which settings screen it
   * is on, not merely that it found some settings.
   */
  navLabel: string;
  /** Page title — names the page ("Organization Settings"), never the module alone. */
  title: string;
  /** One line under the title. Defaults to the active section's description. */
  subtitle?: string;
  /**
   * Autosave status. Omitted on screens — and sections — that still save
   * explicitly; `| undefined` because callers pass it conditionally.
   */
  saveState?: SaveState | undefined;
  onRetrySave?: (() => void) | undefined;
  /**
   * Extra header controls, rendered left of the autosave pill — a HelpLink for
   * the page, and nothing that competes with the pill for the same meaning.
   */
  headerAside?: React.ReactNode;
  /**
   * Set on a settings screen reached from the Administration menu, and the
   * screen draws the shared admin header instead of its own: trail, title and
   * subtitle through `AdminPageHeader`, no icon tile and no back arrow (the
   * trail is the way back, as on every admin page), and a content column that
   * starts at the page gutter rather than centring, so the header lines up with
   * every other admin page's. A member's own settings leave it unset and keep
   * the settings-screen header.
   */
  adminHeader?: boolean | undefined;
  /**
   * Admin header only: a trail written by the screen instead of the one the
   * URL generates. For a screen whose URL parent this viewer cannot open --
   * Members Settings, reached by an officer without the Members hub grant from
   * Organization Settings -- so the way back still leads somewhere they can go.
   */
  breadcrumbs?: BreadcrumbItem[] | undefined;
  /** Renders a back button left of the icon tile when set. */
  onBack?: (() => void) | undefined;
  backLabel?: string;
  /**
   * Renders the URL-derived breadcrumb trail above the header.
   *
   * Opt-in rather than automatic: several settings screens are reached at a
   * path that does not describe where they sit (Organization Settings is
   * `/settings`, a top-level route), and a one-crumb trail there restates the
   * `<h1>` and nothing else. A screen nested under an administration hub has
   * a real trail to show.
   */
  showBreadcrumbs?: boolean;
  /**
   * Content column width. `standard` is the 960px every settings screen reads
   * at and is what a new screen should want.
   *
   * `wide` exists for one case: a panel that puts two working surfaces beside
   * each other rather than stacking them, where 960px does not fit both and
   * narrowing one defeats the reason they are side by side. Email Templates'
   * Templates section is the only such panel — an editor and the live preview
   * of what it renders, which have to be legible at the same time or the
   * preview is just a tab you visit afterwards. Its other four sections are
   * lists and stay `standard`, so the widening is scoped to the panel that
   * needs it rather than to the screen.
   *
   * Deliberately not a free-form class or a pixel number: two widths is a
   * design decision, a hundred is the drift this component was written to end.
   */
  width?: 'standard' | 'wide';
  /**
   * Set when the screen renders inside an administration hub's frame (Events
   * settings is a tab of the Events hub): the hub's header names the page, so
   * the shell keeps its title for screen readers only.
   */
  inHub?: boolean;
  /**
   * A page header that replaces the shell's own back button, icon tile, title
   * and subtitle — for a settings screen that belongs to a group of sibling
   * pages with a shared header (Election and Minutes settings, under
   * Governance). The group's section strip and trail are the way back, so a
   * back button beside them would be a second one; and the header is drawn
   * at the group's width, above the 960px settings column, so its strip lines
   * up with the strip on every other page in the group.
   *
   * A function, handed the shell's header controls (`headerAside` and the
   * autosave pill) to place among the header's own actions. Drawn as a row of
   * their own instead, they left a blank band while the pill was idle, and
   * pushed the page down the moment it first showed "Saving…".
   */
  pageHeader?: ((controls: React.ReactNode) => React.ReactNode) | undefined;
  children: React.ReactNode;
}

export function SettingsLayout<K extends string, S extends string = string>({
  sections,
  activeSection,
  onSectionChange,
  activeSubPage = null,
  onSubPageChange,
  navLabel,
  title,
  subtitle,
  saveState,
  onRetrySave,
  headerAside,
  adminHeader: wantsAdminHeader = false,
  breadcrumbs,
  onBack,
  backLabel = 'Go back',
  showBreadcrumbs = false,
  width = 'standard',
  inHub = false,
  pageHeader,
  children,
}: SettingsLayoutProps<K, S>) {
  const current = sections.find((section) => section.key === activeSection);
  const subPages = current?.subPages ?? [];
  const hasSubPages = subPages.length > 0;

  const sectionHintId = useId();
  const sectionStrip = useRef<HTMLElement>(null);
  const subPageStrip = useRef<HTMLElement>(null);
  // On a phone both strips scroll sideways, and a section reached by a link or
  // a hub card opened with the strip at its start and the active pill past the
  // right edge, so nothing on screen said which section was open. Only the
  // strip's own scrollLeft moves: `scrollIntoView` would also scroll the page
  // vertically, past the header, on first load. Same approach as AdminHubFrame.
  useEffect(() => {
    for (const strip of [sectionStrip.current, subPageStrip.current]) {
      const pill = strip?.querySelector<HTMLElement>('[aria-current="page"]');
      if (!strip || !pill) continue;
      const pillRect = pill.getBoundingClientRect();
      const stripRect = strip.getBoundingClientRect();
      if (pillRect.left >= stripRect.left && pillRect.right <= stripRect.right) continue;
      strip.scrollLeft += pillRect.left - stripRect.left - (stripRect.width - pillRect.width) / 2;
    }
  }, [activeSection, activeSubPage]);
  // An idle pill draws nothing, so it is not a control to hand anyone: passed
  // on, it left an empty actions box — and its gap — under a phone's title.
  const showPill = saveState !== undefined && saveState !== 'idle';
  // A hub-embedded screen or a caller-drawn header keeps its
  // own arrangement.
  const adminHeader = wantsAdminHeader && !inHub && !pageHeader;
  // Any settings screen of the department's rather than the member's own draws
  // its sections the way every administration page does.
  const adminNav = wantsAdminHeader || inHub || pageHeader !== undefined;
  const controls =
    headerAside || showPill ? (
      <>
        {headerAside}
        {showPill ? <SaveStatusPill state={saveState} onRetry={onRetrySave} /> : null}
      </>
    ) : null;

  // No side padding of its own, wherever it renders. AppLayout's gutter is the
  // page's one side padding (the `[data-page-layout]` rule in index.css), and
  // an administration hub's frame adds none. As a page root this shell's
  // padding was stripped by that rule; nested in a page (/account) or a hub
  // (Events Settings) it survived and set the content a second gutter in.
  return (
    <div
      className={`mx-auto ${adminHeader ? 'pb-8' : inHub ? 'pt-3 pb-8' : 'py-8'} ${width === 'wide' ? 'max-w-[1600px]' : pageHeader || adminHeader ? 'max-w-7xl' : 'max-w-6xl'}`}
    >
      {pageHeader?.(controls)}
      {/* One content column at every settings screen, replacing the max-w-4xl /
          5xl / 6xl / 1600px the nine screens had drifted into. `wide` is the
          single documented exception — see the prop. Both caps are applied
          here and on the outer container, because max-w-6xl (1152px) would
          otherwise clamp the wide column back down without anything saying so. */}
      <div
        className={`flex w-full flex-col ${adminNav ? 'gap-3' : 'mx-auto gap-5'} ${width === 'wide' ? 'max-w-[1600px]' : 'max-w-[960px]'}`}
      >
        {/* `mb-0` because this column's own flex gap already spaces the trail
            from the header below it. The admin header draws its own. */}
        {showBreadcrumbs && !adminHeader ? <Breadcrumbs className="mb-0" /> : null}

        {adminHeader ? (
          <AdminPageHeader
            title={title}
            description={subtitle}
            breadcrumbs={breadcrumbs ?? (showBreadcrumbs ? undefined : [])}
            actions={controls}
          />
        ) : null}

        {/* Wraps rather than squeezing: a title, a subtitle and a status pill
            do not fit one row on a
            small phone, and a non-shrinking aside beside a shrinking title
            crushes the title first. Below sm the aside drops to its own line. */}
        {/* Inside a hub the hub's own header and section nav already name this
            screen, so a second icon tile, <h1> and subtitle would repeat them
            and give the page two top-level headings. The title stays for
            heading navigation only; the controls beside it stay as they are. */}
        {pageHeader || adminHeader ? null : inHub && !controls ? (
          <h2 className="sr-only">{title}</h2>
        ) : (
          <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            {inHub ? <h2 className="sr-only">{title}</h2> : null}
            {!inHub && (
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {onBack ? (
                  <button
                    type="button"
                    onClick={onBack}
                    aria-label={backLabel}
                    className="btn-icon text-theme-text-muted hover:text-theme-text-primary shrink-0"
                  >
                    <ArrowLeft className="h-5 w-5" />
                  </button>
                ) : null}
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-800">
                  <SettingsIcon className="h-6 w-6 text-white" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h1 className="text-theme-text-primary text-2xl leading-8 font-bold">{title}</h1>
                  <p className="text-theme-text-muted mt-0.5 text-sm">{subtitle ?? current?.description}</p>
                </div>
              </div>
            )}
            <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">{controls}</div>
          </header>
        )}

        {/* Both navs scroll sideways below md rather than wrapping, so both
            declare themselves as intentional scroll regions: the attribute is
            what exempts their off-screen items from the mobile overflow check,
            and tabIndex is what lets a keyboard reach the items it hides.
            Without the pair, a seventh section pill is simply unreachable. */}
        {adminNav ? (
          <AdminHubNavCard current={current && { label: current.label, hint: current.description }}>
            {/* Beneath a hub these are the third level, so they take the pill
                the hub's pages use; on a screen of its own they are its first,
                and match the tabs of every other admin page. */}
            <div className={inHub ? ADMIN_PAGE_ROW_BAND : undefined}>
              <ScrollCueRow
                className={ADMIN_TAB_ROW}
                role="navigation"
                aria-label={navLabel}
                revealKey={activeSection}
                data-mobile-scroll-region
              >
                {sections.map(({ key, label, description, icon: Icon }) => {
                  const isActive = activeSection === key;
                  return (
                    <Fragment key={key}>
                      <button
                        aria-describedby={`${sectionHintId}-${key}`}
                        type="button"
                        data-hub-label={label}
                        data-hub-hint={description}
                        onClick={() => onSectionChange(key)}
                        className={
                          inHub
                            ? adminPagePill(isActive)
                            : `focus:ring-theme-focus-ring touch:min-h-11 gap-2 px-3 py-2.5 text-sm font-semibold whitespace-nowrap focus:ring-2 focus:outline-hidden focus:ring-inset ${adminTabLook(isActive)}`
                        }
                        aria-current={isActive ? 'page' : undefined}
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {label}
                      </button>
                      <span id={`${sectionHintId}-${key}`} hidden>
                        {description}
                      </span>
                    </Fragment>
                  );
                })}
              </ScrollCueRow>
            </div>
          </AdminHubNavCard>
        ) : (
          <nav
            ref={sectionStrip}
            className="segmented-group hscroll flex gap-1 md:flex-wrap md:overflow-x-visible"
            aria-label={navLabel}
            data-mobile-scroll-region
            tabIndex={0}
          >
            {sections.map(({ key, label, icon: Icon }) => {
              const isActive = activeSection === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSectionChange(key)}
                  className={`settings-section-tab ${isActive ? 'settings-nav-item-active' : ''}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${isActive ? '' : 'text-theme-text-muted'}`} />
                  {label}
                </button>
              );
            })}
          </nav>
        )}

        <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:gap-6">
          {hasSubPages ? (
            <nav
              ref={subPageStrip}
              className="border-theme-surface-border hscroll flex shrink-0 gap-1 border-b pb-2 xl:w-52 xl:flex-col xl:gap-0 xl:border-b-0 xl:border-l xl:pb-0"
              aria-label={current?.subPagesLabel ?? `${current?.label ?? ''} pages`.trim()}
              data-mobile-scroll-region
              tabIndex={0}
            >
              {subPages.map(({ key, label, hint }) => {
                const isActive = activeSubPage === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => onSubPageChange?.(key)}
                    className={`settings-subnav-item ${isActive ? 'settings-subnav-item-active' : ''}`}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <span className="block text-sm font-medium">{label}</span>
                    {hint ? <span className="text-theme-text-muted mt-0.5 hidden text-xs xl:block">{hint}</span> : null}
                  </button>
                );
              })}
            </nav>
          ) : null}

          <div data-page-main className="card min-w-0 flex-1 p-3 sm:p-6">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export default SettingsLayout;
