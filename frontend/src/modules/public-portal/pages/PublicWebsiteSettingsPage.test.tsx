import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import { createMockApiError } from '../../../test/utils';
import type { PublicSiteSettings } from '../types/publicSite';

const mockGet = vi.fn();
const mockUpdate = vi.fn();

vi.mock('../services/publicSiteApi', () => ({
  getPublicSiteSettings: (...args: unknown[]) => mockGet(...args) as unknown,
  updatePublicSiteSettings: (...args: unknown[]) => mockUpdate(...args) as unknown,
  listPublicSitePhotos: () => Promise.resolve({}),
  savePublicSitePhoto: vi.fn(),
  deletePublicSitePhoto: vi.fn(),
  photoImageUrl: () => '/photo',
  apparatusPreviewUrl: (values: Record<string, string>) => `/preview?${new URLSearchParams(values).toString()}`,
}));

const mockOpenPreview = vi.fn();

vi.mock('../services/publicSitePreview', () => ({
  WEBSITE_PREVIEW_URL: '/api/v1/public-site/preview/',
  postPreviewUrl: (postId: string) => `/api/v1/public-site/post-preview/${postId}`,
  openPreview: (...args: unknown[]) => mockOpenPreview(...args) as unknown,
}));

import PublicWebsiteSettingsPage from './PublicWebsiteSettingsPage';

const saved: PublicSiteSettings = {
  enabled: false,
  theme: 'classic',
  tagline: 'Since 1947',
  welcome_text: null,
  about_text: 'Our story.',
  emergency_notice: null,
  show_about: true,
  show_contact: false,
  show_phone: false,
  show_email: false,
  show_address: false,
  show_member_login: false,
  show_events: false,
  show_join: true,
  show_news: false,
  show_minutes: false,
  show_support: false,
  show_history: false,
  show_fundraising: false,
  support_text: null,
  paypal_url: null,
  venmo_url: null,
  zeffy_url: null,
  minutes_posted_publicly: true,
  history_parts_public: true,
  fundraising_goals_public: true,
  join_text: 'We need you.',
  join_form_id: 'form-join',
  program_request_form_id: null,
  public_url: null,
  door_color: null,
  apparatus_color: null,
  apparatus_cab_color: null,
  apparatus_stripe_color: null,
  apparatus_lettering: null,
  apparatus_presets: [
    {
      value: 'red-white',
      label: 'Red and white',
      door_color: '#b3151d',
      apparatus_color: '#b3151d',
      apparatus_cab_color: '#f1f4f4',
      apparatus_stripe_color: '#f1f4f4',
    },
    {
      value: 'lime',
      label: 'Lime-yellow',
      door_color: '#1f3f77',
      apparatus_color: '#cbdd2a',
      apparatus_cab_color: '#cbdd2a',
      apparatus_stripe_color: '#ffffff',
    },
  ],
  form_options: [
    { id: 'form-join', name: 'Join us' },
    { id: 'form-visit', name: 'Request a visit' },
  ],
  form_links_available: true,
  themes: [
    { value: 'classic', label: 'Classic', description: 'White pages under a deep red header.' },
    { value: 'modern', label: 'Modern', description: 'Cool greys under a navy header.' },
    { value: 'heritage', label: 'Heritage', description: 'Cream pages and serif headings.' },
    { value: 'station', label: 'Fire station', description: 'The front of your station.' },
  ],
  contact_on_record: { phone: '(540) 555-0142', email: null, address_lines: ['214 Station Road', 'Cedar Hollow, VA'] },
  servable: true,
};

const everyFieldOf = (settings: PublicSiteSettings) => ({
  enabled: settings.enabled,
  show_about: settings.show_about,
  show_contact: settings.show_contact,
  show_phone: settings.show_phone,
  show_email: settings.show_email,
  show_address: settings.show_address,
  show_member_login: settings.show_member_login,
  show_events: settings.show_events,
  show_join: settings.show_join,
  show_news: settings.show_news,
  show_minutes: settings.show_minutes,
  show_support: settings.show_support,
  show_history: settings.show_history,
  show_fundraising: settings.show_fundraising,
  support_text: settings.support_text,
  paypal_url: settings.paypal_url,
  venmo_url: settings.venmo_url,
  zeffy_url: settings.zeffy_url,
  join_text: settings.join_text,
  join_form_id: settings.join_form_id,
  program_request_form_id: settings.program_request_form_id,
  public_url: settings.public_url,
  theme: settings.theme,
  tagline: settings.tagline,
  welcome_text: settings.welcome_text,
  about_text: settings.about_text,
  emergency_notice: settings.emergency_notice,
  door_color: settings.door_color,
  apparatus_color: settings.apparatus_color,
  apparatus_cab_color: settings.apparatus_cab_color,
  apparatus_stripe_color: settings.apparatus_stripe_color,
  apparatus_lettering: settings.apparatus_lettering,
});

const renderPage = async () => {
  renderWithRouter(<PublicWebsiteSettingsPage />);
  await screen.findByRole('button', { name: 'Save changes' });
};

describe('PublicWebsiteSettingsPage', () => {
  beforeEach(() => {
    mockGet.mockReset();
    mockGet.mockResolvedValue(structuredClone(saved));
    mockUpdate.mockReset();
    mockUpdate.mockImplementation((values: Record<string, unknown>) =>
      Promise.resolve({ ...structuredClone(saved), ...values })
    );
    mockOpenPreview.mockReset();
    mockOpenPreview.mockResolvedValue(true);
  });

  it('announces that it is loading', () => {
    mockGet.mockReturnValue(new Promise(() => {}));
    renderWithRouter(<PublicWebsiteSettingsPage />);
    // The marker is what makes RouteAnnouncer wait for the page to load.
    expect(screen.getByRole('status', { name: 'Loading the public website settings' })).toHaveAttribute(
      'data-loading-indicator'
    );
  });

  it('opens the contact details themselves from the Contact page section', async () => {
    await renderPage();
    expect(screen.getByRole('link', { name: 'Organization Settings' })).toHaveAttribute(
      'href',
      '/settings?tab=general&page=contact'
    );
  });

  describe('the preview', () => {
    it('opens the website in a tab of its own, published or not', async () => {
      const user = userEvent.setup();
      await renderPage();

      expect(screen.getByText(/whether or not it is published/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Preview website, opens in a new tab' }));

      expect(mockOpenPreview).toHaveBeenCalledWith('/api/v1/public-site/preview/');
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('says it shows what is saved while there are changes that are not', async () => {
      const user = userEvent.setup();
      await renderPage();

      await user.type(screen.getByLabelText(/^Tagline/), '!');

      expect(screen.getByText(/as they were last saved, not the changes on this screen/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Preview website, opens in a new tab' })).toBeEnabled();
    });
  });

  describe('the apparatus colors', () => {
    const inStation = () => {
      mockGet.mockResolvedValue({ ...structuredClone(saved), theme: 'station' });
    };

    it('are asked only for the look that draws an engine', async () => {
      const user = userEvent.setup();
      await renderPage();
      expect(screen.queryByRole('group', { name: 'Your apparatus colors' })).not.toBeInTheDocument();

      await user.click(screen.getByRole('radio', { name: /Fire station/ }));

      expect(screen.getByRole('group', { name: 'Your apparatus colors' })).toBeInTheDocument();
    });

    it('saves a set and the name on the cab', async () => {
      const user = userEvent.setup();
      inStation();
      await renderPage();
      expect(screen.getByRole('button', { name: 'Red and white' })).toHaveAttribute('aria-pressed', 'true');

      await user.click(screen.getByRole('button', { name: 'Lime-yellow' }));
      await user.type(screen.getByLabelText(/^Name on the cab/), 'OAKVILLE');
      expect(screen.getByLabelText('Engine body')).toHaveValue('#cbdd2a');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() =>
        expect(mockUpdate).toHaveBeenCalledWith({
          ...everyFieldOf(saved),
          theme: 'station',
          door_color: '#1f3f77',
          apparatus_color: '#cbdd2a',
          apparatus_cab_color: '#cbdd2a',
          apparatus_stripe_color: '#ffffff',
          apparatus_lettering: 'OAKVILLE',
        })
      );
    });

    it('sends null for a name that was taken off', async () => {
      const user = userEvent.setup();
      mockGet.mockResolvedValue({ ...structuredClone(saved), theme: 'station', apparatus_lettering: 'OLD' });
      await renderPage();

      await user.clear(screen.getByLabelText(/^Name on the cab/));
      await user.click(screen.getByRole('button', { name: 'Save changes' }));

      await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ ...everyFieldOf(saved), theme: 'station' }));
    });

    it('redraws the picture once a color has settled', async () => {
      const user = userEvent.setup();
      inStation();
      await renderPage();

      await user.click(screen.getByRole('button', { name: 'Lime-yellow' }));

      const picture = screen.getByRole('img', { name: /Your engine under a bay door/ });
      await waitFor(() => expect(picture.getAttribute('src')).toContain('apparatus_color=%23cbdd2a'));
    });
  });

  it('shows what is saved and nothing to save until something changes', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { name: 'The website is set to not published' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Tagline/)).toHaveValue('Since 1947');
    expect(screen.getByRole('radio', { name: /Classic/ })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Show the About page' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  });

  it('shows each contact detail the record holds, and says when it holds none', async () => {
    await renderPage();

    const phone = screen.getByRole('checkbox', { name: /Phone number/ });
    expect(phone).not.toBeChecked();
    expect(screen.getByText('(540) 555-0142')).toBeInTheDocument();
    expect(screen.getByText('214 Station Road, Cedar Hollow, VA')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Email address/ })).toHaveAccessibleName(
      /Nothing on record, so nothing is shown/
    );
  });

  it('sends every field on a save, with an emptied box as null', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.clear(screen.getByLabelText(/^Tagline/));
    await user.click(screen.getByRole('radio', { name: /Heritage/ }));
    await user.click(screen.getByRole('checkbox', { name: /Phone number/ }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1));
    expect(mockUpdate).toHaveBeenCalledWith({
      ...everyFieldOf(saved),
      tagline: null,
      theme: 'heritage',
      show_phone: true,
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled());
  });

  it('asks before publishing, and publishes nothing when the answer is not yet', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('switch', { name: 'Publish the website' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Publish the website?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Not yet' }));

    expect(mockUpdate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('publishes once the question is answered', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('switch', { name: 'Publish the website' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ ...everyFieldOf(saved), enabled: true }));
    expect(await screen.findByRole('heading', { name: 'The website is set to published' })).toBeInTheDocument();
  });

  it('asks before taking a published website down', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), enabled: true });
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('switch', { name: 'Publish the website' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Take the website down?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Keep it published' }));
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('keeps what was typed and says why when a save is refused', async () => {
    mockUpdate.mockRejectedValue(createMockApiError('The server is unavailable', 503));
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByLabelText(/^Welcome text/), 'Hello');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('The server is unavailable')).toBeInTheDocument();
    expect(screen.getByLabelText(/^Welcome text/)).toHaveValue('Hello');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
  });

  it('sends the events switch, the chosen forms and the website address', async () => {
    const user = userEvent.setup();
    await renderPage();

    expect(screen.getByLabelText(/^Membership interest form/)).toHaveValue('form-join');
    await user.click(screen.getByRole('switch', { name: 'Show the Events page' }));
    await user.selectOptions(screen.getByLabelText(/^Program request form/), 'Request a visit');
    await user.selectOptions(screen.getByLabelText(/^Membership interest form/), 'No form');
    await user.type(screen.getByLabelText(/^Website address/), 'https://www.example.org');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        ...everyFieldOf(saved),
        show_events: true,
        program_request_form_id: 'form-visit',
        join_form_id: null,
        public_url: 'https://www.example.org',
      })
    );
  });

  it('clears a link to a form that is no longer offered on the next save', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), join_form_id: 'form-unpublished' });
    const user = userEvent.setup();
    await renderPage();

    expect(screen.getByLabelText(/^Membership interest form/)).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    await user.type(screen.getByLabelText(/^Join text/), '!');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        ...everyFieldOf(saved),
        join_text: 'We need you.!',
        join_form_id: null,
      })
    );
  });

  it('puts a refused website address on its own field', async () => {
    mockUpdate.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 422,
        data: {
          detail: [{ loc: ['body', 'public_url'], msg: 'Enter only the website\u2019s address', type: 'value_error' }],
        },
      },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByLabelText(/^Website address/), 'https://example.org/about');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const field = await screen.findByLabelText(/^Website address/);
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(field).toHaveValue('https://example.org/about');
  });

  it('disables the form pickers and says why when no form can be linked', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), form_links_available: false });
    await renderPage();

    expect(screen.getByLabelText(/^Membership interest form/)).toBeDisabled();
    expect(screen.getByLabelText(/^Program request form/)).toBeDisabled();
    expect(screen.getAllByText(/No form can be linked right now/)).toHaveLength(2);
  });

  it('sends the support page, its text and each donation link', async () => {
    const user = userEvent.setup();
    await renderPage();

    await user.click(screen.getByRole('switch', { name: 'Show the Support page' }));
    await user.type(screen.getByLabelText(/^Support text/), 'Every gift buys equipment.');
    await user.type(screen.getByLabelText(/^Venmo link/), ' https://venmo.com/u/fcvfd ');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() =>
      expect(mockUpdate).toHaveBeenCalledWith({
        ...everyFieldOf(saved),
        show_support: true,
        support_text: 'Every gift buys equipment.',
        venmo_url: 'https://venmo.com/u/fcvfd',
      })
    );
  });

  it('puts a refused donation link on its own field', async () => {
    mockUpdate.mockRejectedValue({
      isAxiosError: true,
      response: {
        status: 422,
        data: {
          detail: [{ loc: ['body', 'paypal_url'], msg: 'Enter the address of your PayPal page', type: 'value_error' }],
        },
      },
    });
    const user = userEvent.setup();
    await renderPage();

    await user.type(screen.getByLabelText(/^PayPal link/), 'https://example.org/give');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    const field = await screen.findByLabelText(/^PayPal link/);
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByLabelText(/^Venmo link/)).not.toHaveAttribute('aria-invalid');
  });

  it('says the Minutes page shows nothing while the department does not post minutes publicly', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), minutes_posted_publicly: false });
    const user = userEvent.setup();
    await renderPage();

    expect(screen.getByText(/does not post its minutes publicly/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show the Minutes page' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ ...everyFieldOf(saved), show_minutes: true }));
  });

  it('does not warn about minutes where the department does post them publicly', async () => {
    await renderPage();

    expect(screen.queryByText(/does not post its minutes publicly/)).not.toBeInTheDocument();
  });

  it('says there is no History page while History has made nothing public', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), history_parts_public: false });
    const user = userEvent.setup();
    await renderPage();

    expect(screen.getByText(/History has no part switched on/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'Show the History pages' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ ...everyFieldOf(saved), show_history: true }));
  });

  it('says no goal is listed while no campaign is marked for the website', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), fundraising_goals_public: false });
    const user = userEvent.setup();
    await renderPage();

    expect(screen.getByText(/No active campaign is marked for the public website/)).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: 'List fundraising goals' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith({ ...everyFieldOf(saved), show_fundraising: true }));
  });

  it('does not warn about fundraising goals where a campaign is marked', async () => {
    await renderPage();

    expect(screen.queryByText(/No active campaign is marked for the public website/)).not.toBeInTheDocument();
  });

  it('does not warn about History where it has parts switched on for the public', async () => {
    await renderPage();

    expect(screen.queryByText(/History has no part switched on/)).not.toBeInTheDocument();
  });

  it('warns that nothing is served where there is more than one department', async () => {
    mockGet.mockResolvedValue({ ...structuredClone(saved), servable: false });
    await renderPage();

    expect(screen.getByText(/holds more than one department/)).toBeInTheDocument();
  });

  it('says so when the settings cannot be loaded', async () => {
    mockGet.mockRejectedValue(createMockApiError('No access', 403));
    renderWithRouter(<PublicWebsiteSettingsPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('No access');
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument();
  });
});
