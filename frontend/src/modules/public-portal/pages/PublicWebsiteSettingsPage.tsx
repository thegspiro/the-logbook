/**
 * Public Website settings
 *
 * The website this installation publishes for the department's community:
 * whether it is on, which look it wears, its text, and a switch for each page
 * and each contact detail. The pages themselves are rendered by the backend
 * and served on the installation's public website port, never on the address
 * members sign in at.
 *
 * Everything is saved by the one Save button, and every field the form owns
 * is sent on each save, so a box that was emptied is cleared rather than left
 * as it was (CLAUDE.md pitfall #1, update half).
 */

import React, { useEffect, useState } from 'react';
import { Link } from 'react-router';
import toast from 'react-hot-toast';
import { AdminPageHeader } from '../../../components/admin/AdminPageHeader';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { ErrorSummary, FormField, SkeletonText } from '../../../components/ux';
import { useConfirm } from '../../../contexts/ConfirmContext';
import { useFieldErrors, type FieldSpecs } from '../../../hooks/useFieldErrors';
import { getErrorMessage } from '../../../utils/errorHandling';
import { blankToNull } from '../../../utils/formValues';
import { ApparatusColors, LETTERING_MAX_LENGTH } from '../components/ApparatusColors';
import { PreviewButton } from '../components/PreviewButton';
import { WebsitePhotos } from '../components/WebsitePhotos';
import { getPublicSiteSettings, updatePublicSiteSettings } from '../services/publicSiteApi';
import { WEBSITE_PREVIEW_URL } from '../services/publicSitePreview';
import type { PublicSiteFormLinks, PublicSiteSettings, PublicSiteSwitches, PublicSiteText } from '../types/publicSite';

type TextField = keyof PublicSiteText;
type SwitchField = keyof PublicSiteSwitches;
type FormLinkField = keyof PublicSiteFormLinks;

interface FormState extends PublicSiteSwitches {
  theme: string;
  tagline: string;
  welcome_text: string;
  about_text: string;
  emergency_notice: string;
  join_text: string;
  public_url: string;
  support_text: string;
  paypal_url: string;
  venmo_url: string;
  zeffy_url: string;
  door_color: string;
  apparatus_color: string;
  apparatus_cab_color: string;
  apparatus_stripe_color: string;
  apparatus_lettering: string;
  /** A form's id, or '' for none: what a <select> holds. */
  join_form_id: string;
  program_request_form_id: string;
}

// Mirrors the limits in backend/app/schemas/public_site.py.
const MAX_LENGTH: Record<TextField, number> = {
  tagline: 200,
  welcome_text: 2000,
  about_text: 20000,
  emergency_notice: 200,
  join_text: 5000,
  public_url: 255,
  support_text: 5000,
  paypal_url: 255,
  venmo_url: 255,
  zeffy_url: 255,
  door_color: 7,
  apparatus_color: 7,
  apparatus_cab_color: 7,
  apparatus_stripe_color: 7,
  apparatus_lettering: LETTERING_MAX_LENGTH,
};

const FIELDS: FieldSpecs<TextField> = {
  public_url: { id: 'public-site-public-url', label: 'Website address' },
  emergency_notice: { id: 'public-site-emergency-notice', label: 'Emergency notice' },
  tagline: { id: 'public-site-tagline', label: 'Tagline' },
  welcome_text: { id: 'public-site-welcome-text', label: 'Welcome text' },
  about_text: { id: 'public-site-about-text', label: 'About text' },
  join_text: { id: 'public-site-join-text', label: 'Join text' },
  support_text: { id: 'public-site-support-text', label: 'Support text' },
  paypal_url: { id: 'public-site-paypal-url', label: 'PayPal link' },
  venmo_url: { id: 'public-site-venmo-url', label: 'Venmo link' },
  zeffy_url: { id: 'public-site-zeffy-url', label: 'Zeffy link' },
  door_color: { id: 'public-site-door_color', label: 'Bay door' },
  apparatus_color: { id: 'public-site-apparatus_color', label: 'Engine body' },
  apparatus_cab_color: { id: 'public-site-apparatus_cab_color', label: 'Engine cab' },
  apparatus_stripe_color: { id: 'public-site-apparatus_stripe_color', label: 'Stripe' },
  apparatus_lettering: { id: 'public-site-apparatus_lettering', label: 'Name on the cab' },
};

/** One per provider the backend accepts, in the order the website shows the buttons. */
const DONATION_FIELDS: readonly { name: 'paypal_url' | 'venmo_url' | 'zeffy_url'; example: string }[] = [
  { name: 'paypal_url', example: 'https://www.paypal.com/donate/?hosted_button_id=…' },
  { name: 'venmo_url', example: 'https://venmo.com/u/your-department' },
  { name: 'zeffy_url', example: 'https://www.zeffy.com/en-US/donation-form/…' },
];

const FORM_LINK_FIELDS: readonly FormLinkField[] = ['join_form_id', 'program_request_form_id'];

const SWITCH_FIELDS: readonly SwitchField[] = [
  'enabled',
  'show_about',
  'show_contact',
  'show_phone',
  'show_email',
  'show_address',
  'show_member_login',
  'show_events',
  'show_join',
  'show_news',
  'show_minutes',
  'show_support',
  'show_history',
  'show_fundraising',
];

/** The one look that draws an engine; PublicSiteTheme.STATION on the backend. */
const STATION_THEME = 'station';

const APPARATUS_FIELDS = [
  'door_color',
  'apparatus_color',
  'apparatus_cab_color',
  'apparatus_stripe_color',
  'apparatus_lettering',
] as const;

const TEXT_FIELDS: readonly TextField[] = [
  'tagline',
  'welcome_text',
  'about_text',
  'emergency_notice',
  'join_text',
  'public_url',
  'support_text',
  'paypal_url',
  'venmo_url',
  'zeffy_url',
  ...APPARATUS_FIELDS,
];

function toForm(settings: PublicSiteSettings): FormState {
  // A linked form that has since been unpublished or made private is no
  // longer among the options. It reads as "none", so the next save clears the
  // stale link instead of sending back an id the server would refuse.
  const offered = (id: string | null) => (id && settings.form_options.some((form) => form.id === id) ? id : '');
  return {
    show_events: settings.show_events,
    show_join: settings.show_join,
    show_news: settings.show_news,
    show_minutes: settings.show_minutes,
    show_support: settings.show_support,
    show_history: settings.show_history,
    show_fundraising: settings.show_fundraising,
    support_text: settings.support_text ?? '',
    paypal_url: settings.paypal_url ?? '',
    venmo_url: settings.venmo_url ?? '',
    zeffy_url: settings.zeffy_url ?? '',
    door_color: settings.door_color ?? '',
    apparatus_color: settings.apparatus_color ?? '',
    apparatus_cab_color: settings.apparatus_cab_color ?? '',
    apparatus_stripe_color: settings.apparatus_stripe_color ?? '',
    apparatus_lettering: settings.apparatus_lettering ?? '',
    join_text: settings.join_text ?? '',
    public_url: settings.public_url ?? '',
    join_form_id: offered(settings.join_form_id),
    program_request_form_id: offered(settings.program_request_form_id),
    enabled: settings.enabled,
    show_about: settings.show_about,
    show_contact: settings.show_contact,
    show_phone: settings.show_phone,
    show_email: settings.show_email,
    show_address: settings.show_address,
    show_member_login: settings.show_member_login,
    theme: settings.theme,
    tagline: settings.tagline ?? '',
    welcome_text: settings.welcome_text ?? '',
    about_text: settings.about_text ?? '',
    emergency_notice: settings.emergency_notice ?? '',
  };
}

function isDirty(form: FormState, saved: FormState): boolean {
  return (
    form.theme !== saved.theme ||
    SWITCH_FIELDS.some((name) => form[name] !== saved[name]) ||
    FORM_LINK_FIELDS.some((name) => form[name] !== saved[name]) ||
    TEXT_FIELDS.some((name) => form[name].trim() !== saved[name].trim())
  );
}

const PublicWebsiteSettingsPage: React.FC = () => {
  const { confirm } = useConfirm();
  const [settings, setSettings] = useState<PublicSiteSettings | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  const { errors, formError, summary, clear, setError, setFromApiError } = useFieldErrors(FIELDS);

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
    return () => {
      cancelled = true;
    };
  }, []);

  const setSwitch = (name: SwitchField, value: boolean) => {
    setForm((prev) => (prev ? { ...prev, [name]: value } : prev));
  };

  const setFormLink = (name: FormLinkField, value: string) => {
    setForm((prev) => (prev ? { ...prev, [name]: value } : prev));
  };

  const setText = (name: TextField, value: string) => {
    setForm((prev) => (prev ? { ...prev, [name]: value } : prev));
    setError(name, null);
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
              'Every page stops answering at once and visitors see "Not found" until it is published again. Your text and choices are kept.',
            confirmLabel: 'Take it down',
            cancelLabel: 'Keep it published',
            variant: 'danger',
          });
      if (!ok) return;
    }
    setSaving(true);
    clear();
    try {
      const updated = await updatePublicSiteSettings({
        enabled: form.enabled,
        show_about: form.show_about,
        show_contact: form.show_contact,
        show_phone: form.show_phone,
        show_email: form.show_email,
        show_address: form.show_address,
        show_member_login: form.show_member_login,
        show_events: form.show_events,
        show_join: form.show_join,
        show_news: form.show_news,
        show_minutes: form.show_minutes,
        show_support: form.show_support,
        show_history: form.show_history,
        show_fundraising: form.show_fundraising,
        support_text: blankToNull(form.support_text),
        paypal_url: blankToNull(form.paypal_url),
        venmo_url: blankToNull(form.venmo_url),
        zeffy_url: blankToNull(form.zeffy_url),
        door_color: blankToNull(form.door_color),
        apparatus_color: blankToNull(form.apparatus_color),
        apparatus_cab_color: blankToNull(form.apparatus_cab_color),
        apparatus_stripe_color: blankToNull(form.apparatus_stripe_color),
        apparatus_lettering: blankToNull(form.apparatus_lettering),
        join_text: blankToNull(form.join_text),
        public_url: blankToNull(form.public_url),
        join_form_id: blankToNull(form.join_form_id),
        program_request_form_id: blankToNull(form.program_request_form_id),
        theme: form.theme,
        tagline: blankToNull(form.tagline),
        welcome_text: blankToNull(form.welcome_text),
        about_text: blankToNull(form.about_text),
        emergency_notice: blankToNull(form.emergency_notice),
      });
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

  const header = (
    <div className="pb-6">
      <AdminPageHeader
        title="Public Website"
        description="The website this installation publishes for your community"
      />
    </div>
  );

  if (loadError) {
    return (
      <div className="max-w-4xl">
        {header}
        <p className="alert-warning rounded-md p-3 text-sm" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!settings || !form) {
    return (
      <div className="max-w-4xl">
        {header}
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
      </div>
    );
  }

  const record = settings.contact_on_record;
  const address = record.address_lines.join(', ');
  const contactChoices: { name: SwitchField; label: string; value: string }[] = [
    { name: 'show_phone', label: 'Phone number', value: record.phone ?? '' },
    { name: 'show_email', label: 'Email address', value: record.email ?? '' },
    { name: 'show_address', label: 'Address', value: address },
  ];
  const dirty = isDirty(form, toForm(settings));

  // One of the two "which public form does this page link to" pickers. A
  // function, not a component declared in this body: a component type made
  // afresh on every render would remount the <select> and drop its focus.
  const formLinkSelect = (name: FormLinkField, label: string, effect: string) => (
    <FormField
      id={`public-site-${name}`}
      label={label}
      optional
      hint={
        settings.form_links_available
          ? `${effect} The form opens at the address members sign in at, so that address becomes public.`
          : 'No form can be linked right now: the Forms module is off, or the address members sign in at is not one the public can reach.'
      }
    >
      {(field) => (
        <select
          {...field}
          className="form-input"
          value={form[name]}
          disabled={saving || !settings.form_links_available}
          onChange={(event) => setFormLink(name, event.target.value)}
        >
          <option value="">No form</option>
          {settings.form_options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.name}
            </option>
          ))}
        </select>
      )}
    </FormField>
  );

  return (
    <div className="max-w-4xl">
      {header}

      <form
        className="space-y-6"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <ErrorSummary items={summary} formError={formError} focusKey={focusKey} title="These could not be saved" />

        {!settings.servable && (
          <p className="alert-warning rounded-md p-3 text-sm" role="note">
            This installation holds more than one department, so the public website is not served for any of them. A
            visitor carries no department, and the website answers only where there is exactly one.
          </p>
        )}

        <section aria-labelledby="public-site-status" className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 grow basis-64">
              <h2 id="public-site-status" className="text-theme-text-primary text-lg font-semibold">
                {form.enabled ? 'The website is set to published' : 'The website is set to not published'}
              </h2>
              <p className="text-theme-text-secondary mt-1 text-sm">
                Until it is published, every page answers &ldquo;Not found&rdquo; and names nobody.
              </p>
            </div>
            <SettingsToggle
              checked={form.enabled}
              onChange={(next) => setSwitch('enabled', next)}
              disabled={saving}
              label="Publish the website"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PreviewButton url={WEBSITE_PREVIEW_URL} label="Preview website" />
            <p className="text-theme-text-muted min-w-0 grow basis-64 text-sm">
              {dirty
                ? 'The preview shows the settings as they were last saved, not the changes on this screen.'
                : 'See the website as a visitor would, whether or not it is published. Only members who manage the website can open it.'}
            </p>
          </div>
          <p className="text-theme-text-muted text-sm">
            The website is served on this installation&rsquo;s public website port, not at the address members sign in
            at. Whoever runs the server points your public address at that port.
          </p>
          <FormField
            id={FIELDS.public_url.id}
            label={FIELDS.public_url.label}
            optional
            hint="Where the public reaches the website, for example https://www.example.org. Once it is set, each page tells search engines its own address and the website publishes a sitemap and, with News on, a news feed."
            error={errors.public_url}
            maxLength={MAX_LENGTH.public_url}
          >
            {(field) => (
              <input
                {...field}
                type="url"
                inputMode="url"
                autoComplete="off"
                className="form-input"
                value={form.public_url}
                disabled={saving}
                onChange={(event) => setText('public_url', event.target.value)}
              />
            )}
          </FormField>
        </section>

        <section aria-labelledby="public-site-look" className="card space-y-3 p-4">
          <h2 id="public-site-look" className="text-theme-text-primary text-lg font-semibold">
            Look
          </h2>
          <div role="radiogroup" aria-labelledby="public-site-look" className="grid gap-2 sm:grid-cols-2">
            {settings.themes.map((theme) => (
              <label
                key={theme.value}
                htmlFor={`public-site-theme-${theme.value}`}
                className="card-secondary mobile-touch-row cursor-pointer items-start gap-3 rounded-md p-3"
              >
                <input
                  type="radio"
                  id={`public-site-theme-${theme.value}`}
                  name="public-site-theme"
                  value={theme.value}
                  checked={form.theme === theme.value}
                  disabled={saving}
                  onChange={() => setForm((prev) => (prev ? { ...prev, theme: theme.value } : prev))}
                  className="mt-1 shrink-0"
                />
                <span className="text-sm">
                  <span className="text-theme-text-primary block font-medium">{theme.label}</span>
                  <span className="text-theme-text-muted mt-0.5 block text-xs">{theme.description}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-theme-text-muted text-sm">
            Every look can show your own photos. Add them under{' '}
            <a href="#photos" className="font-semibold underline">
              Photos
            </a>
            , at the end of this page.
          </p>
          {form.theme === STATION_THEME && (
            <ApparatusColors
              values={{
                door_color: form.door_color,
                apparatus_color: form.apparatus_color,
                apparatus_cab_color: form.apparatus_cab_color,
                apparatus_stripe_color: form.apparatus_stripe_color,
                apparatus_lettering: form.apparatus_lettering,
              }}
              presets={settings.apparatus_presets}
              errors={errors}
              disabled={saving}
              onChange={(changes) => {
                setForm((prev) => (prev ? { ...prev, ...changes } : prev));
                for (const name of APPARATUS_FIELDS) if (name in changes) setError(name, null);
              }}
            />
          )}
        </section>

        <section aria-labelledby="public-site-home" className="card space-y-4 p-4">
          <h2 id="public-site-home" className="text-theme-text-primary text-lg font-semibold">
            Every page and the home page
          </h2>
          <FormField
            id={FIELDS.emergency_notice.id}
            label={FIELDS.emergency_notice.label}
            optional
            hint="Shown in a band at the top of every page, for example: In an emergency, call 911."
            error={errors.emergency_notice}
            maxLength={MAX_LENGTH.emergency_notice}
            count={form.emergency_notice.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={form.emergency_notice}
                disabled={saving}
                onChange={(event) => setText('emergency_notice', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={FIELDS.tagline.id}
            label={FIELDS.tagline.label}
            optional
            hint="One line under the department's name on the home page, or the headline there in the Fire station look. Search engines show it too."
            error={errors.tagline}
            maxLength={MAX_LENGTH.tagline}
            count={form.tagline.length}
          >
            {(field) => (
              <input
                {...field}
                type="text"
                className="form-input"
                value={form.tagline}
                disabled={saving}
                onChange={(event) => setText('tagline', event.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={FIELDS.welcome_text.id}
            label={FIELDS.welcome_text.label}
            optional
            hint="Plain text. Leave a blank line between paragraphs."
            error={errors.welcome_text}
            maxLength={MAX_LENGTH.welcome_text}
            count={form.welcome_text.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={5}
                className="form-input"
                value={form.welcome_text}
                disabled={saving}
                onChange={(event) => setText('welcome_text', event.target.value)}
              />
            )}
          </FormField>
        </section>

        <section aria-labelledby="public-site-about" className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-about" className="text-theme-text-primary text-lg font-semibold">
              About page
            </h2>
            <SettingsToggle
              checked={form.show_about}
              onChange={(next) => setSwitch('show_about', next)}
              disabled={saving}
              label="Show the About page"
            />
          </div>
          <FormField
            id={FIELDS.about_text.id}
            label={FIELDS.about_text.label}
            optional
            hint="Plain text. Leave a blank line between paragraphs. The founding year and county on the department's record are shown above it."
            error={errors.about_text}
            maxLength={MAX_LENGTH.about_text}
            count={form.about_text.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={10}
                className="form-input"
                value={form.about_text}
                disabled={saving}
                onChange={(event) => setText('about_text', event.target.value)}
              />
            )}
          </FormField>
        </section>

        <section aria-labelledby="public-site-events" className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-events" className="text-theme-text-primary text-lg font-semibold">
              Events page
            </h2>
            <SettingsToggle
              checked={form.show_events}
              onChange={(next) => setSwitch('show_events', next)}
              disabled={saving}
              label="Show the Events page"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            Lists upcoming events of four types: public education, fundraiser, ceremony and social. Drafts, cancelled
            events and every other type, such as training and business meetings, are never shown. The next three also
            appear on the home page.
          </p>
          {formLinkSelect(
            'program_request_form_id',
            'Program request form',
            'Adds a "Request a visit or program" button under the list.'
          )}
        </section>

        <section aria-labelledby="public-site-news" className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-news" className="text-theme-text-primary text-lg font-semibold">
              News page
            </h2>
            <SettingsToggle
              checked={form.show_news}
              onChange={(next) => setSwitch('show_news', next)}
              disabled={saving}
              label="Show the News page"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            Lists the posts you have published, newest first, each on a page of its own. The latest three also appear on
            the home page. Drafts are never shown.
          </p>
          <p>
            <Link to="/admin/public-website/news" className="btn-secondary inline-flex items-center">
              Write and manage posts
            </Link>
          </p>
        </section>

        <section aria-labelledby="public-site-minutes" className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-minutes" className="text-theme-text-primary text-lg font-semibold">
              Minutes page
            </h2>
            <SettingsToggle
              checked={form.show_minutes}
              onChange={(next) => setSwitch('show_minutes', next)}
              disabled={saving}
              label="Show the Minutes page"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            Lists the meeting minutes your department has posted publicly, each on a page of its own. Only the public
            copies are shown, exactly as they were posted. This switch can hide them from the website; it cannot show
            minutes that were not posted publicly.
          </p>
          {!settings.minutes_posted_publicly && (
            <p className="alert-warning rounded-md p-3 text-sm" role="note">
              Your department does not post its minutes publicly, so this page is not on the website whatever this
              switch says. That is decided in the Minutes settings, under public posting.
            </p>
          )}
        </section>

        <section aria-labelledby="public-site-history" className="card space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-history" className="text-theme-text-primary text-lg font-semibold">
              History pages
            </h2>
            <SettingsToggle
              checked={form.show_history}
              onChange={(next) => setSwitch('show_history', next)}
              disabled={saving}
              label="Show the History pages"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            Shows the parts of History your department has made public: Today in history, the timeline, the honor roll,
            people, articles, events, photos, documents, apparatus and stations. Which parts, and which records, is
            decided in History, and only each record’s cleared public copy is shown. This switch can hide them from the
            website; it cannot show anything History has not made public.
          </p>
          {!settings.history_parts_public && (
            <p className="alert-warning rounded-md p-3 text-sm" role="note">
              History has no part switched on for the public, so there is no History page on the website whatever this
              switch says. That is decided in History, under its public website settings.
            </p>
          )}
        </section>

        <section aria-labelledby="public-site-join" className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-join" className="text-theme-text-primary text-lg font-semibold">
              Join page
            </h2>
            <SettingsToggle
              checked={form.show_join}
              onChange={(next) => setSwitch('show_join', next)}
              disabled={saving}
              label="Show the Join page"
            />
          </div>
          <FormField
            id={FIELDS.join_text.id}
            label={FIELDS.join_text.label}
            optional
            hint="Plain text. Leave a blank line between paragraphs."
            error={errors.join_text}
            maxLength={MAX_LENGTH.join_text}
            count={form.join_text.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={6}
                className="form-input"
                value={form.join_text}
                disabled={saving}
                onChange={(event) => setText('join_text', event.target.value)}
              />
            )}
          </FormField>
          {formLinkSelect(
            'join_form_id',
            'Membership interest form',
            'Adds a "Tell us you are interested" button under the text.'
          )}
        </section>

        <section aria-labelledby="public-site-support" className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-support" className="text-theme-text-primary text-lg font-semibold">
              Support page
            </h2>
            <SettingsToggle
              checked={form.show_support}
              onChange={(next) => setSwitch('show_support', next)}
              disabled={saving}
              label="Show the Support page"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            Your own words, and a button for each donation page you link below. A button opens your department&rsquo;s
            page at that service; the website takes no payment itself.
          </p>
          <FormField
            id={FIELDS.support_text.id}
            label={FIELDS.support_text.label}
            optional
            hint="Plain text. Leave a blank line between paragraphs."
            error={errors.support_text}
            maxLength={MAX_LENGTH.support_text}
            count={form.support_text.length}
          >
            {(field) => (
              <textarea
                {...field}
                rows={5}
                className="form-input"
                value={form.support_text}
                disabled={saving}
                onChange={(event) => setText('support_text', event.target.value)}
              />
            )}
          </FormField>
          {DONATION_FIELDS.map(({ name, example }) => (
            <FormField
              key={name}
              id={FIELDS[name].id}
              label={FIELDS[name].label}
              optional
              hint={`The address of your department's page, for example ${example}`}
              error={errors[name]}
              maxLength={MAX_LENGTH[name]}
            >
              {(field) => (
                <input
                  {...field}
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  className="form-input"
                  value={form[name]}
                  disabled={saving}
                  onChange={(event) => setText(name, event.target.value)}
                />
              )}
            </FormField>
          ))}
          <div className="border-theme-surface-border space-y-3 border-t pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-theme-text-primary font-semibold">Fundraising goals</h3>
              <SettingsToggle
                checked={form.show_fundraising}
                onChange={(next) => setSwitch('show_fundraising', next)}
                disabled={saving}
                label="List fundraising goals"
              />
            </div>
            <p className="text-theme-text-secondary text-sm">
              Lists, on the Support page, the active campaigns marked for the public website in Fundraising. Which
              campaigns, and whether each shows its goal, the amount raised or a progress bar, is chosen on the
              campaign. Nothing about a donor is shown. This switch can hide them all; it cannot list a campaign that is
              not marked. The goals appear only while the Support page is on.
            </p>
            {!settings.fundraising_goals_public && (
              <p className="alert-warning rounded-md p-3 text-sm" role="note">
                No active campaign is marked for the public website, so no goal is listed whatever this switch says.
                That is chosen on each campaign, in Fundraising.
              </p>
            )}
          </div>
        </section>

        <section aria-labelledby="public-site-contact" className="card space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="public-site-contact" className="text-theme-text-primary text-lg font-semibold">
              Contact page
            </h2>
            <SettingsToggle
              checked={form.show_contact}
              onChange={(next) => setSwitch('show_contact', next)}
              disabled={saving}
              label="Show the Contact page"
            />
          </div>
          <p className="text-theme-text-secondary text-sm">
            The details come from the department&rsquo;s own record, so the website always matches it. Change them under{' '}
            <Link to="/settings?tab=general&page=contact" className="font-semibold underline">
              Organization Settings
            </Link>
            . Each is shown only while its box is ticked.
          </p>
          <fieldset className="space-y-2">
            <legend className="form-label">Show on the website</legend>
            {contactChoices.map(({ name, label, value }) => (
              <label
                key={name}
                htmlFor={`public-site-${name}`}
                className="card-secondary mobile-touch-row cursor-pointer gap-3 rounded-md p-3"
              >
                <input
                  type="checkbox"
                  id={`public-site-${name}`}
                  checked={form[name]}
                  disabled={saving}
                  onChange={(event) => setSwitch(name, event.target.checked)}
                  className="form-checkbox shrink-0"
                />
                <span className="min-w-0 text-sm">
                  <span className="text-theme-text-primary block font-medium">{label}</span>
                  <span className="text-theme-text-muted mt-0.5 block text-xs break-words">
                    {value || 'Nothing on record, so nothing is shown'}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </section>

        <section aria-labelledby="public-site-footer" className="card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 grow basis-64">
              <h2 id="public-site-footer" className="text-theme-text-primary text-lg font-semibold">
                Member sign-in link
              </h2>
              <p className="text-theme-text-secondary mt-1 text-sm">
                A link in the footer to the address members sign in at. Leave it off to keep that address off the public
                website.
              </p>
            </div>
            <SettingsToggle
              checked={form.show_member_login}
              onChange={(next) => setSwitch('show_member_login', next)}
              disabled={saving}
              label="Show the member sign-in link"
            />
          </div>
        </section>

        <div className="flex flex-wrap items-center justify-end gap-3">
          {dirty && <span className="text-theme-text-muted text-sm">You have changes that are not saved.</span>}
          <button type="submit" className="btn-primary" disabled={saving || !dirty}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </form>

      <WebsitePhotos />
    </div>
  );
};

export default PublicWebsiteSettingsPage;
