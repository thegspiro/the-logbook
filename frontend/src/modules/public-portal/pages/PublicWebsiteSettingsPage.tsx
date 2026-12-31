/**
 * Public Website editor
 *
 * The website this installation publishes for the department's community, one
 * screen for each of its pages. The pages themselves are rendered by the
 * backend and served on the installation's public website port, never on the
 * address members sign in at.
 *
 * The screens share one form. Changes made on several of them are kept while
 * moving between them and saved together by the Save button, which is pinned in
 * view while there is anything to save. A photo is the exception: it is saved from its own dialog.
 */

import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { SettingsLayout } from '../../../components/settings/SettingsLayout';
import { ErrorSummary, SkeletonText } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useFieldErrors } from '../../../hooks/useFieldErrors';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import { useUnsavedChanges } from '../../../hooks/useUnsavedChanges';
import { getErrorMessage } from '../../../utils/errorHandling';
import { PreviewButton } from '../components/PreviewButton';
import { WebsitePhoto } from '../components/WebsitePhoto';
import { WebsitePreviewButton, WebsitePreviewPane } from '../components/WebsitePreview';
import { WebsiteScreen } from '../components/WebsiteScreens';
import { getPublicSiteSettings, listPublicSitePhotos, updatePublicSiteSettings } from '../services/publicSiteApi';
import type { PublicSitePhotos, PublicSiteSettings } from '../types/publicSite';
import {
  FIELDS,
  PHOTO_ON,
  changedScreens,
  draftOf,
  photoKey,
  previewOf,
  screenFromUrl,
  screenLabel,
  screenOfFieldId,
  sectionOf,
  toForm,
  toUpdate,
  urlOfScreen,
  websiteSections,
  type PageKey,
  type ScreenKey,
  type SectionKey,
  type TextField,
  type WebsiteForm,
} from '../websiteEditor';

const TITLE = 'Public Website';
const DESCRIPTION = 'The website this installation publishes for your community';

const FORM_ID = 'public-site-form';
const SCREEN_HEADING_ID = 'public-site-screen';

const isTextField = (name: string): name is TextField => name in FIELDS;

const PublicWebsiteSettingsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const [searchParams, setSearchParams] = useSearchParams();
  const screen = screenFromUrl(searchParams);
  const [settings, setSettings] = useState<PublicSiteSettings | null>(null);
  const [form, setForm] = useState<WebsiteForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [photos, setPhotos] = useState<PublicSitePhotos | null>(null);
  const [photosError, setPhotosError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const { errors, formError, summary, clear, setError, setFromApiError } = useFieldErrors(FIELDS);
  // What takes focus once the screen it is on has been drawn.
  const focusNext = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPublicSiteSettings()
      .then((data) => {
        if (cancelled) return;
        setSettings(data);
        setForm(toForm(data));
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoadError(getErrorMessage(err, 'Unable to load the public website settings'));
      });
    listPublicSitePhotos()
      .then((data) => {
        if (!cancelled) setPhotos(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) setPhotosError(getErrorMessage(err, 'Unable to load the photos'));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const id = focusNext.current;
    if (!id) return;
    focusNext.current = null;
    const target = document.getElementById(id);
    target?.focus();
    target?.scrollIntoView?.({ block: 'center' });
  }, [screen]);

  const changed = settings && form ? changedScreens(form, toForm(settings)) : [];
  const dirty = changed.length > 0;
  useUnsavedChanges({ hasChanges: dirty });
  const guardLinks = useLeaveGuard(dirty);

  const show = (next: ScreenKey) => setSearchParams(urlOfScreen(next));

  /** Shows a screen and moves to something on it, for a control that leaves the screen it is on. */
  const goTo = (next: ScreenKey, elementId: string) => {
    if (next === screen) {
      const target = document.getElementById(elementId);
      target?.focus();
      target?.scrollIntoView?.({ block: 'center' });
      return;
    }
    focusNext.current = elementId;
    show(next);
  };

  const change = (changes: Partial<WebsiteForm>) => {
    setForm((prev) => (prev ? { ...prev, ...changes } : prev));
    for (const name of Object.keys(changes)) if (isTextField(name)) setError(name, null);
  };

  const discard = async () => {
    if (!settings) return;
    const ok = await confirm({
      title: 'Discard unsaved changes?',
      message: `Your changes in ${changed.map(screenLabel).join(', ')} go back to what was last saved.`,
      confirmLabel: 'Discard changes',
      cancelLabel: 'Keep editing',
      variant: 'warning',
    });
    if (!ok) return;
    setForm(toForm(settings));
    clear();
  };

  const save = async () => {
    if (!form || !settings) return;
    if (form.enabled !== settings.enabled) {
      const ok = form.enabled
        ? await confirm({
            title: 'Publish the website?',
            message:
              'Anyone who can reach your public website address will see the pages and contact details switched on here. Members-only information is never shown.',
            confirmLabel: 'Publish',
            cancelLabel: 'Not yet',
            variant: 'warning',
          })
        : await confirm({
            title: 'Take the website down?',
            message:
              'Every page stops answering at once and visitors see “Not found” until it is published again. Your text and choices are kept.',
            confirmLabel: 'Take it down',
            cancelLabel: 'Keep it published',
            variant: 'danger',
          });
      if (!ok) return;
    }
    setSaving(true);
    clear();
    try {
      const updated = await updatePublicSiteSettings(toUpdate(form));
      setSettings(updated);
      setForm(toForm(updated));
      toast.success(updated.enabled ? 'Saved. The website is published.' : 'Saved. The website is not published.');
    } catch (err: unknown) {
      setFromApiError(err, 'Could not save the public website settings');
      setFocusKey((key) => key + 1);
    } finally {
      setSaving(false);
    }
  };

  if (loadError || !settings || !form) {
    return (
      <div className="max-w-[960px]">
        <div className="pb-6">
          <AdminPageHeader title={TITLE} description={DESCRIPTION} />
        </div>
        {loadError ? (
          <p className="alert-warning rounded-md p-3 text-sm" role="alert">
            {loadError}
          </p>
        ) : (
          <div
            className="card space-y-3 p-4"
            role="status"
            aria-label="Loading the public website settings"
            data-loading-indicator=""
          >
            <SkeletonText className="w-48" />
            <SkeletonText className="w-full" />
            <SkeletonText className="w-2/3" />
          </div>
        )}
      </div>
    );
  }

  const section = sectionOf(screen);
  const photoSlot = PHOTO_ON[screen];
  const preview = previewOf(screen, settings);
  const draft = draftOf(screen, form, settings);
  const drawn = draft && { ...draft, settings: toUpdate(form), redraw: photoKey(photos) };

  return (
    <div onClickCapture={guardLinks}>
      <SettingsLayout<SectionKey, PageKey>
        adminHeader
        width="wide"
        showBreadcrumbs
        title={TITLE}
        subtitle={DESCRIPTION}
        headerAside={<PreviewButton url={preview.url} label={preview.label} />}
        navLabel="Public website sections"
        sections={websiteSections(form, settings)}
        activeSection={section}
        onSectionChange={(next) => show(next === 'pages' ? 'home' : next)}
        activeSubPage={section === 'pages' ? (screen as PageKey) : null}
        onSubPageChange={show}
      >
        <div className="clear-of-action-bar space-y-5">
          <ErrorSummary
            items={summary}
            formError={formError}
            focusKey={focusKey}
            title="These could not be saved"
            onGoTo={(fieldId) => goTo(screenOfFieldId(fieldId) ?? screen, fieldId)}
          />
          {!settings.servable && (
            <p className="alert-warning rounded-md p-3 text-sm" role="note">
              This installation holds more than one department, so the public website is not served for any of them. A
              visitor carries no department, and the website answers only where there is exactly one.
            </p>
          )}
          <div className={drawn ? '@container' : undefined}>
            <div className={drawn ? 'gap-6 @min-[40rem]:grid @min-[40rem]:grid-cols-2' : undefined}>
              <div className="min-w-0 space-y-5">
                {drawn && <WebsitePreviewButton key={`button-${screen}`} {...drawn} />}
                <form
                  id={FORM_ID}
                  aria-labelledby={SCREEN_HEADING_ID}
                  className="space-y-5"
                  noValidate
                  onSubmit={(event) => {
                    event.preventDefault();
                    // Enter in a box submits even while the Save button has nothing to save.
                    if (dirty && !saving) void save();
                  }}
                >
                  <WebsiteScreen
                    screen={screen}
                    settings={settings}
                    form={form}
                    photos={photos}
                    errors={errors}
                    disabled={saving}
                    change={change}
                    open={(next) => goTo(next, SCREEN_HEADING_ID)}
                  />
                </form>
                {/* Outside the form: its dialog is a form of its own. */}
                {photoSlot && (
                  <WebsitePhoto
                    key={photoSlot}
                    slot={photoSlot}
                    photos={photos}
                    loadError={photosError}
                    onChange={(slot, photo) =>
                      setPhotos((prev) => {
                        const next: PublicSitePhotos = { ...prev };
                        if (photo) next[slot] = photo;
                        else delete next[slot];
                        return next;
                      })
                    }
                  />
                )}
              </div>
              {drawn && <WebsitePreviewPane key={screen} {...drawn} />}
            </div>
          </div>
        </div>
        {/* Pinned only once there is something to save: until then it would
            cover the end of what is being read, a good part of a phone. */}
        <div
          className={`-mx-3 mt-6 -mb-3 flex flex-wrap items-center justify-end gap-3 pt-3 sm:-mx-6 sm:-mb-6 sm:px-6 ${
            dirty ? 'sticky-action-bar' : 'border-theme-surface-border border-t px-4 pb-3'
          }`}
        >
          {dirty && (
            <p className="text-theme-text-muted min-w-0 grow basis-full text-sm sm:basis-48" role="status">
              Not saved yet: {changed.map(screenLabel).join(', ')}.
              <span className="max-sm:sr-only"> “{preview.label}” opens what was last saved.</span>
            </p>
          )}
          {dirty && (
            <button type="button" className="btn-secondary" disabled={saving} onClick={() => void discard()}>
              Discard
            </button>
          )}
          <button type="submit" form={FORM_ID} className="btn-primary" disabled={saving || !dirty}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </SettingsLayout>
    </div>
  );
};

export default PublicWebsiteSettingsPage;
