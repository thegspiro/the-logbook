/**
 * The screens of the Public Website editor: one for each page of the website,
 * and three for what belongs to the whole of it. They draw and change the one
 * form that `PublicWebsiteSettingsPage` holds and saves.
 */

import React from 'react';
import { Link } from 'react-router';
import { SettingsToggle } from '../../../components/settings/SettingsToggle';
import { FormField } from '../../../components/ux';
import type { FieldErrors } from '../../../hooks/useFieldErrors';
import type { PublicSiteSettings } from '../types/publicSite';
import {
  APPARATUS_FIELDS,
  FIELDS,
  MAX_LENGTH,
  PAGE_STATE_LABEL,
  WEBSITE_PAGES,
  pageState,
  type FormLinkField,
  type ScreenKey,
  type SwitchField,
  type TextField,
  type WebsiteForm,
} from '../websiteEditor';
import { ApparatusColors } from './ApparatusColors';

/** The one look that draws an engine; PublicSiteTheme.STATION on the backend. */
const STATION_THEME = 'station';

const PLAIN_TEXT = 'Plain text. Leave a blank line between paragraphs.';

/** One per provider the backend accepts, in the order the website shows the buttons. */
const DONATION_FIELDS: readonly { name: 'paypal_url' | 'venmo_url' | 'zeffy_url'; example: string }[] = [
  { name: 'paypal_url', example: 'https://www.paypal.com/donate/?hosted_button_id=…' },
  { name: 'venmo_url', example: 'https://venmo.com/u/your-department' },
  { name: 'zeffy_url', example: 'https://www.zeffy.com/en-US/donation-form/…' },
];

interface ScreenProps {
  settings: PublicSiteSettings;
  form: WebsiteForm;
  errors: FieldErrors<TextField>;
  disabled: boolean;
  change: (changes: Partial<WebsiteForm>) => void;
  /** Brings up another screen of the editor. */
  open: (screen: ScreenKey) => void;
}

const Warning: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="alert-warning rounded-md p-3 text-sm" role="note">
    {children}
  </p>
);

const Explanation: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-theme-text-secondary text-sm">{children}</p>
);

interface ScreenHeadingProps {
  title: string;
  /** The page's own switch. */
  shown?: { name: SwitchField; label: string };
  screen: ScreenProps;
}

const ScreenHeading: React.FC<ScreenHeadingProps> = ({ title, shown, screen }) => (
  <div className="flex flex-wrap items-center justify-between gap-3">
    <h2 id="public-site-screen" tabIndex={-1} className="text-theme-text-primary text-lg font-semibold outline-hidden">
      {title}
    </h2>
    {shown && (
      <SettingsToggle
        checked={screen.form[shown.name]}
        onChange={(next) => screen.change({ [shown.name]: next })}
        disabled={screen.disabled}
        label={shown.label}
      />
    )}
  </div>
);

interface TextBoxProps {
  name: TextField;
  hint: string;
  /** Rows of a box for paragraphs; left out, the box is one line. */
  rows?: number;
  isUrl?: boolean;
  screen: ScreenProps;
}

const TextBox: React.FC<TextBoxProps> = ({ name, hint, rows, isUrl, screen }) => (
  <FormField
    id={FIELDS[name].id}
    label={FIELDS[name].label}
    optional
    hint={hint}
    error={screen.errors[name]}
    maxLength={MAX_LENGTH[name]}
    count={isUrl ? undefined : screen.form[name].length}
  >
    {(field) => {
      const control = {
        ...field,
        className: 'form-input',
        value: screen.form[name],
        disabled: screen.disabled,
        onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
          screen.change({ [name]: event.target.value }),
      };
      if (rows) return <textarea {...control} rows={rows} />;
      return isUrl ? (
        <input {...control} type="url" inputMode="url" autoComplete="off" />
      ) : (
        <input {...control} type="text" />
      );
    }}
  </FormField>
);

interface FormPickerProps {
  name: FormLinkField;
  label: string;
  effect: string;
  screen: ScreenProps;
}

/** Which public form a page links to. */
const FormPicker: React.FC<FormPickerProps> = ({ name, label, effect, screen }) => {
  const { settings, form, disabled, change } = screen;
  return (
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
          disabled={disabled || !settings.form_links_available}
          onChange={(event) => change({ [name]: event.target.value })}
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
};

const OverviewScreen: React.FC<ScreenProps> = (screen) => {
  const { settings, form, disabled, change, open } = screen;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 grow basis-64">
          <h2
            id="public-site-screen"
            tabIndex={-1}
            className="text-theme-text-primary text-lg font-semibold outline-hidden"
          >
            {form.enabled ? 'The website is set to published' : 'The website is set to not published'}
          </h2>
          <p className="text-theme-text-secondary mt-1 text-sm">
            Until it is published, every page answers &ldquo;Not found&rdquo; and names nobody. Preview it at any time:
            only members who manage the website can open the preview.
          </p>
        </div>
        <SettingsToggle
          checked={form.enabled}
          onChange={(next) => change({ enabled: next })}
          disabled={disabled}
          label="Publish the website"
        />
      </div>

      <section aria-labelledby="public-site-pages" className="border-theme-surface-border border-t pt-5">
        <h3 id="public-site-pages" className="text-theme-text-primary font-semibold">
          Pages
        </h3>
        <p className="text-theme-text-secondary mt-1 text-sm">
          Switch on the pages you want, then edit each one on a screen of its own.
        </p>
        <ul className="divide-theme-surface-border mt-2 divide-y">
          {WEBSITE_PAGES.map((page) => {
            const { shown } = page;
            return (
              <li key={page.key} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-theme-text-primary text-sm font-medium">{page.label}</p>
                  <p className="text-theme-text-muted text-xs">
                    {shown ? PAGE_STATE_LABEL[pageState(page, form, settings)] : 'Always on'}
                  </p>
                </div>
                <button type="button" className="btn-secondary" onClick={() => open(page.key)}>
                  Edit <span className="sr-only">the {page.label} page</span>
                </button>
                {shown ? (
                  <SettingsToggle
                    checked={form[shown]}
                    onChange={(next) => change({ [shown]: next })}
                    disabled={disabled}
                    label={`Show the ${page.label} page`}
                  />
                ) : (
                  // Holds the switch's column, so every Edit button lines up.
                  <span className="w-11 shrink-0" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-labelledby="public-site-address" className="border-theme-surface-border space-y-3 border-t pt-5">
        <h3 id="public-site-address" className="text-theme-text-primary font-semibold">
          Address
        </h3>
        <Explanation>
          The website is served on this installation&rsquo;s public website port, not at the address members sign in at.
          Whoever runs the server points your public address at that port.
        </Explanation>
        <TextBox
          name="public_url"
          isUrl
          hint="Where the public reaches the website, for example https://www.example.org. Once it is set, each page tells search engines its own address and the website publishes a sitemap and, with News on, a news feed."
          screen={screen}
        />
      </section>
    </>
  );
};

const LookScreen: React.FC<ScreenProps> = (screen) => {
  const { settings, form, errors, disabled, change } = screen;
  return (
    <>
      <ScreenHeading title="Look" screen={screen} />
      <div role="radiogroup" aria-labelledby="public-site-screen" className="grid gap-2 sm:grid-cols-2">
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
              disabled={disabled}
              onChange={() => change({ theme: theme.value })}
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
        Every look can show your own photos. Add each one on the screen of the page it appears on, under Pages.
      </p>
      {form.theme === STATION_THEME && (
        <ApparatusColors
          values={
            Object.fromEntries(APPARATUS_FIELDS.map((name) => [name, form[name]])) as Record<
              (typeof APPARATUS_FIELDS)[number],
              string
            >
          }
          presets={settings.apparatus_presets}
          errors={errors}
          disabled={disabled}
          onChange={change}
        />
      )}
    </>
  );
};

const HomeScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="Home page" screen={screen} />
    <TextBox
      name="tagline"
      hint="One line under the department's name on the home page, or the headline there in the Fire station look. Search engines show it too."
      screen={screen}
    />
    <TextBox name="welcome_text" rows={8} hint={PLAIN_TEXT} screen={screen} />
  </>
);

const AboutScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="About page" shown={{ name: 'show_about', label: 'Show the About page' }} screen={screen} />
    <TextBox
      name="about_text"
      rows={14}
      hint={`${PLAIN_TEXT} The founding year and county on the department's record are shown above it.`}
      screen={screen}
    />
  </>
);

const HistoryScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading
      title="History pages"
      shown={{ name: 'show_history', label: 'Show the History pages' }}
      screen={screen}
    />
    <Explanation>
      Shows the parts of History your department has made public: Today in history, the timeline, the honor roll,
      people, articles, events, photos, documents, apparatus and stations. Which parts, and which records, is decided in
      History, and only each record’s cleared public copy is shown. This switch can hide them from the website; it
      cannot show anything History has not made public.
    </Explanation>
    {!screen.settings.history_parts_public && (
      <Warning>
        History has no part switched on for the public, so there is no History page on the website whatever this switch
        says. That is decided in History, under its public website settings.
      </Warning>
    )}
  </>
);

const EventsScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="Events page" shown={{ name: 'show_events', label: 'Show the Events page' }} screen={screen} />
    <Explanation>
      Lists upcoming events of four types: public education, fundraiser, ceremony and social. Drafts, cancelled events
      and every other type, such as training and business meetings, are never shown. The next three also appear on the
      home page.
    </Explanation>
    <FormPicker
      name="program_request_form_id"
      label="Program request form"
      effect={'Adds a "Request a visit or program" button under the list.'}
      screen={screen}
    />
  </>
);

const NewsScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="News page" shown={{ name: 'show_news', label: 'Show the News page' }} screen={screen} />
    <Explanation>
      Lists the posts you have published, newest first, each on a page of its own. The latest three also appear on the
      home page. Drafts are never shown.
    </Explanation>
    <p>
      <Link to="/admin/public-website/news" className="btn-secondary inline-flex items-center">
        Write and manage posts
      </Link>
    </p>
  </>
);

const MinutesScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading
      title="Minutes page"
      shown={{ name: 'show_minutes', label: 'Show the Minutes page' }}
      screen={screen}
    />
    <Explanation>
      Lists the meeting minutes your department has posted publicly, each on a page of its own. Only the public copies
      are shown, exactly as they were posted. This switch can hide them from the website; it cannot show minutes that
      were not posted publicly.
    </Explanation>
    {!screen.settings.minutes_posted_publicly && (
      <Warning>
        Your department does not post its minutes publicly, so this page is not on the website whatever this switch
        says. That is decided in the Minutes settings, under public posting.
      </Warning>
    )}
  </>
);

const JoinScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="Join page" shown={{ name: 'show_join', label: 'Show the Join page' }} screen={screen} />
    <TextBox name="join_text" rows={8} hint={PLAIN_TEXT} screen={screen} />
    <FormPicker
      name="join_form_id"
      label="Membership interest form"
      effect={'Adds a "Tell us you are interested" button under the text.'}
      screen={screen}
    />
  </>
);

const SupportScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading
      title="Support page"
      shown={{ name: 'show_support', label: 'Show the Support page' }}
      screen={screen}
    />
    <Explanation>
      Your own words, and a button for each donation page you link below. A button opens your department&rsquo;s page at
      that service; the website takes no payment itself.
    </Explanation>
    <TextBox name="support_text" rows={6} hint={PLAIN_TEXT} screen={screen} />
    {DONATION_FIELDS.map(({ name, example }) => (
      <TextBox
        key={name}
        name={name}
        isUrl
        hint={`The address of your department's page, for example ${example}`}
        screen={screen}
      />
    ))}
    <div className="border-theme-surface-border space-y-3 border-t pt-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-theme-text-primary font-semibold">Fundraising goals</h3>
        <SettingsToggle
          checked={screen.form.show_fundraising}
          onChange={(next) => screen.change({ show_fundraising: next })}
          disabled={screen.disabled}
          label="List fundraising goals"
        />
      </div>
      <Explanation>
        Lists, on the Support page, the active campaigns marked for the public website in Fundraising. Which campaigns,
        and whether each shows its goal, the amount raised or a progress bar, is chosen on the campaign. Nothing about a
        donor is shown. This switch can hide them all; it cannot list a campaign that is not marked. The goals appear
        only while the Support page is on.
      </Explanation>
      {!screen.settings.fundraising_goals_public && (
        <Warning>
          No active campaign is marked for the public website, so no goal is listed whatever this switch says. That is
          chosen on each campaign, in Fundraising.
        </Warning>
      )}
    </div>
  </>
);

const ContactScreen: React.FC<ScreenProps> = (screen) => {
  const { settings, form, disabled, change } = screen;
  const record = settings.contact_on_record;
  const details: { name: SwitchField; label: string; value: string }[] = [
    { name: 'show_phone', label: 'Phone number', value: record.phone ?? '' },
    { name: 'show_email', label: 'Email address', value: record.email ?? '' },
    { name: 'show_address', label: 'Address', value: record.address_lines.join(', ') },
  ];
  return (
    <>
      <ScreenHeading
        title="Contact page"
        shown={{ name: 'show_contact', label: 'Show the Contact page' }}
        screen={screen}
      />
      <Explanation>
        The details come from the department&rsquo;s own record, so the website always matches it. Change them under{' '}
        <Link to="/settings?tab=general&page=contact" className="font-semibold underline">
          Organization Settings
        </Link>
        . Each is shown only while its box is ticked.
      </Explanation>
      <fieldset className="space-y-2">
        <legend className="form-label">Show on the website</legend>
        {details.map(({ name, label, value }) => (
          <label
            key={name}
            htmlFor={`public-site-${name}`}
            className="card-secondary mobile-touch-row cursor-pointer gap-3 rounded-md p-3"
          >
            <input
              type="checkbox"
              id={`public-site-${name}`}
              checked={form[name]}
              disabled={disabled}
              onChange={(event) => change({ [name]: event.target.checked })}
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
    </>
  );
};

const EveryPageScreen: React.FC<ScreenProps> = (screen) => (
  <>
    <ScreenHeading title="On every page" screen={screen} />
    <TextBox
      name="emergency_notice"
      hint="Shown in a band at the top of every page, for example: In an emergency, call 911."
      screen={screen}
    />
    <div className="border-theme-surface-border flex flex-wrap items-center justify-between gap-3 border-t pt-5">
      <div className="min-w-0 grow basis-64">
        <h3 className="text-theme-text-primary font-semibold">Member sign-in link</h3>
        <p className="text-theme-text-secondary mt-1 text-sm">
          A link in the footer to the address members sign in at. Leave it off to keep that address off the public
          website.
        </p>
      </div>
      <SettingsToggle
        checked={screen.form.show_member_login}
        onChange={(next) => screen.change({ show_member_login: next })}
        disabled={screen.disabled}
        label="Show the member sign-in link"
      />
    </div>
  </>
);

const SCREENS: Record<ScreenKey, React.FC<ScreenProps>> = {
  overview: OverviewScreen,
  look: LookScreen,
  home: HomeScreen,
  about: AboutScreen,
  history: HistoryScreen,
  events: EventsScreen,
  news: NewsScreen,
  minutes: MinutesScreen,
  join: JoinScreen,
  support: SupportScreen,
  contact: ContactScreen,
  'every-page': EveryPageScreen,
};

/** The open screen. */
export const WebsiteScreen: React.FC<ScreenProps & { screen: ScreenKey }> = ({ screen, ...props }) => {
  const Screen = SCREENS[screen];
  return <Screen {...props} />;
};

export default WebsiteScreen;
