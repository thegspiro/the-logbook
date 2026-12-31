import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link } from 'react-router';
import { renderWithRouter } from '../test/utils';
import { UserSettingsPage } from './UserSettingsPage';
import * as apiModule from '../services/api';
import { usePushNotifications } from '../hooks/usePushNotifications';
import type { MemberEmailChoices } from '../types/user';
import toast from 'react-hot-toast';
import { readSignedOutNotice } from '../utils/signedOutNotice';

const { mockGetEnabledModules, mockLoadPage } = vi.hoisted(() => ({
  mockGetEnabledModules: vi.fn(),
  mockLoadPage: vi.fn(),
}));

vi.mock('../utils/browserNavigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/browserNavigation')>()),
  loadPage: (path: string) => mockLoadPage(path) as unknown,
}));

// Mock the API module
vi.mock('../services/api', () => ({
  authService: {
    changePassword: vi.fn().mockResolvedValue(undefined),
    emailPasswordLink: () => mockEmailPasswordLink() as unknown,
  },
  organizationService: { getEnabledModules: mockGetEnabledModules },
  userService: {
    getUserWithRoles: vi.fn(),
    updateUserProfile: vi.fn(),
    getNotificationPreferences: vi.fn(),
    getMyEmailChoices: vi.fn(),
    updateNotificationPreferences: vi.fn().mockResolvedValue(undefined),
    getMyConsents: vi.fn(),
    setMyConsent: vi.fn().mockResolvedValue(undefined),
    getMyProfileVisibility: vi.fn(),
    setMyProfileVisibility: vi.fn(),
    checkContactInfoEnabled: vi.fn(),
  },
}));

vi.mock('../hooks/usePushNotifications', () => ({
  usePushNotifications: vi.fn(() => ({ supported: false, needsInstall: false })),
}));

const defaultProfile = {
  id: 'user-123',
  username: 'jdoe',
  email: 'jdoe@example.com',
  first_name: 'John',
  last_name: 'Doe',
  phone: '555-1234',
  mobile: '',
  membership_number: 'FD-0042',
  rank: 'firefighter',
  station: 'Station 1',
  address_street: '',
  address_city: '',
  address_state: '',
  address_zip: '',
  address_country: 'USA',
  emergency_contacts: [],
  roles: [],
};

const emailChoices: MemberEmailChoices = {
  email_notifications: true,
  choices: [
    {
      key: 'event_reminders',
      label: 'Event reminders',
      audience: 'members',
      includes: ['Reminders before events you are attending'],
      enabled: true,
    },
    {
      key: 'shift_notices',
      label: 'Shift notices',
      audience: 'members',
      includes: ['Shift reminders'],
      enabled: false,
    },
  ],
  always_sent: ['Election ballots', 'Department messages'],
};

// Mock auth store
const mockEndSessionLocally = vi.fn().mockResolvedValue(undefined);
const mockLoadUser = vi.hoisted(() => vi.fn());
const mockEmailPasswordLink = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({ provider: null as string | null }));
vi.mock('../stores/authStore', () => {
  const state = () => ({
    user: {
      id: 'user-123',
      username: 'jdoe',
      email: 'jdoe@example.com',
      organization_id: 'org-456',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions: [],
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      sign_in_provider: session.provider,
    },
    loadUser: mockLoadUser,
    signOutUnconfirmed: false,
    endSessionLocally: () => mockEndSessionLocally() as unknown,
    checkPermission: () => false,
  });
  // Callable and carrying getState, as the real store is: the page refreshes
  // the signed-in user through getState after a name change.
  return { useAuthStore: Object.assign(state, { getState: state }) };
});

// Mock theme context
vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({
    theme: 'dark',
    setTheme: vi.fn(),
  }),
}));

// Mock useRanks hook
vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    formatRank: (code: string | null | undefined) => (code === 'firefighter' ? 'Firefighter' : (code ?? '')),
  }),
}));

// Mock react-hot-toast
vi.mock('react-hot-toast', () => ({
  default: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('UserSettingsPage', () => {
  const { userService } = apiModule;

  beforeEach(() => {
    // The page mirrors the selected section into `?tab=`, and renderWithRouter
    // uses a BrowserRouter over the one shared jsdom window — so without this
    // reset a test that clicks a tab decides which section the NEXT test opens
    // on.
    window.history.pushState({}, '', '/account');
    vi.clearAllMocks();
    mockGetEnabledModules.mockResolvedValue({
      configured: true,
      enabled_modules: ['notifications'],
    });
    vi.mocked(userService.getUserWithRoles).mockResolvedValue(defaultProfile as never);
    vi.mocked(userService.getNotificationPreferences).mockResolvedValue({
      email_notifications: true,
      sms_notifications: true,
      event_reminders: true,
      training_reminders: true,
    });
    vi.mocked(userService.getMyEmailChoices).mockReset();
    vi.mocked(userService.getMyEmailChoices).mockResolvedValue(emailChoices);
    vi.mocked(userService.getMyConsents).mockResolvedValue([
      { consent_type: 'sms_notifications', granted: true, updated_at: null },
    ]);
    vi.mocked(userService.getMyProfileVisibility).mockReset();
    vi.mocked(userService.getMyProfileVisibility).mockResolvedValue({
      email: true,
      personal_email: false,
      phone: true,
      mobile: true,
      address: false,
    });
    vi.mocked(userService.setMyProfileVisibility).mockReset();
    vi.mocked(userService.setMyProfileVisibility).mockImplementation((v) => Promise.resolve(v));
    vi.mocked(userService.checkContactInfoEnabled).mockReset();
    vi.mocked(userService.checkContactInfoEnabled).mockResolvedValue({
      enabled: true,
      show_email: true,
      show_phone: true,
      show_mobile: true,
    });
  });

  it('loads and saves email and SMS preferences without push when Notifications is off', async () => {
    mockGetEnabledModules.mockResolvedValue({ configured: true, enabled_modules: [] });
    window.history.replaceState({}, '', '/account?tab=notifications');
    const user = userEvent.setup();
    renderWithRouter(<UserSettingsPage />);

    const shiftNotices = await screen.findByRole('switch', { name: 'Shift notices' });
    expect(screen.getByRole('switch', { name: 'Email Notifications' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Push notifications on this device' })).not.toBeInTheDocument();
    expect(usePushNotifications).toHaveBeenLastCalledWith(false);
    expect(usePushNotifications).not.toHaveBeenCalledWith(true);
    expect(userService.getNotificationPreferences).toHaveBeenCalledWith('user-123');
    expect(userService.getMyEmailChoices).toHaveBeenCalled();

    await user.click(shiftNotices);
    await user.click(screen.getByRole('button', { name: 'Save Preferences' }));
    expect(userService.updateNotificationPreferences).toHaveBeenCalledWith('user-123', {
      email_notifications: true,
      sms_notifications: true,
      email_kinds: { event_reminders: true, shift_notices: true },
    });
  });

  it('tells an iPhone browser that lock-screen alerts need the installed app', async () => {
    vi.mocked(usePushNotifications).mockReturnValue({
      supported: false,
      needsInstall: true,
      subscribed: false,
      permission: 'default',
      busy: false,
      error: null,
      subscribe: vi.fn(),
      unsubscribe: vi.fn(),
    });
    window.history.replaceState({}, '', '/account?tab=notifications');
    try {
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText(/lock-screen alerts only work in the installed app/)).toHaveTextContent(
        'Add to Home Screen'
      );
      expect(screen.queryByRole('switch', { name: 'Push notifications on this device' })).not.toBeInTheDocument();
    } finally {
      vi.mocked(usePushNotifications).mockReset();
    }
  });

  it('enables push requests once Notifications is known to be on', async () => {
    renderWithRouter(<UserSettingsPage />);

    expect(usePushNotifications).toHaveBeenCalledWith(false);
    await waitFor(() => expect(usePushNotifications).toHaveBeenLastCalledWith(true));
  });

  describe('Password Tab', () => {
    const openPasswordTab = async (user: ReturnType<typeof userEvent.setup>) => {
      renderWithRouter(<UserSettingsPage />);
      await user.click(screen.getByRole('button', { name: /^password$/i }));
    };

    it('shows the rules before anything is typed', async () => {
      // W04: they appeared only once typing started.
      const user = userEvent.setup();
      await openPasswordTab(user);

      expect(screen.getByText('At least 12 characters')).toBeInTheDocument();
      expect(screen.getByText('No runs like 123, abc or qwerty')).toBeInTheDocument();
    });

    it('says which rules are met in text, not only by icon', async () => {
      // W03-10: the state was an aria-hidden icon, silent to a screen reader.
      const user = userEvent.setup();
      await openPasswordTab(user);

      await user.type(screen.getByLabelText(/^new password/i), 'Abcdef123!xyz');

      const rule = (name: string) => screen.getAllByRole('listitem').find((li) => li.textContent?.endsWith(name));
      expect(rule('One number')).toHaveTextContent('Met: One number');
      expect(rule('No runs like 123, abc or qwerty')).toHaveTextContent('Not met: No runs like 123, abc or qwerty');
    });

    it('signs out and says why after a successful change', async () => {
      // W04-1: the change ends every session, so reloading the user hit a 401
      // and the member reached sign-in with no word that it had worked.
      const user = userEvent.setup();
      await openPasswordTab(user);

      await user.type(screen.getByLabelText(/^current password/i), 'Old$Hydrant947');
      await user.type(screen.getByLabelText(/^new password/i), 'Tanker$Green583');
      await user.type(screen.getByLabelText(/^confirm new password/i), 'Tanker$Green583');
      await user.click(screen.getByRole('button', { name: /^change password$/i }));

      await waitFor(() => expect(mockLoadPage).toHaveBeenCalledWith('/login'));
      expect(mockEndSessionLocally).toHaveBeenCalled();
      expect(readSignedOutNotice().reason).toBe('password_changed');
    });

    describe('for a member who signed in with Google', () => {
      beforeEach(() => {
        session.provider = 'google';
        mockEmailPasswordLink.mockReset();
        mockEmailPasswordLink.mockResolvedValue({ sent: true, expires_in_minutes: 30 });
      });
      afterEach(() => {
        session.provider = null;
      });

      it('emails a link to set a backup password without the old one', async () => {
        const user = userEvent.setup();
        await openPasswordTab(user);
        expect(screen.getByText(/you don.t need to know an old password/i)).toBeInTheDocument();

        await user.click(screen.getByRole('button', { name: /email me a link to set a password/i }));

        expect(await screen.findByRole('status')).toHaveTextContent(
          'We emailed a link to jdoe@example.com. It works for 30 minutes.'
        );
      });

      it('says when no second link was sent', async () => {
        mockEmailPasswordLink.mockResolvedValue({ sent: false, expires_in_minutes: 30 });
        const user = userEvent.setup();
        await openPasswordTab(user);

        await user.click(screen.getByRole('button', { name: /email me a link to set a password/i }));

        expect(await screen.findByRole('status')).toHaveTextContent(/already emailed you a link/i);
      });
    });

    it('offers no backup link to a member who signed in with a password', async () => {
      const user = userEvent.setup();
      await openPasswordTab(user);
      expect(screen.queryByText('Backup Password')).not.toBeInTheDocument();
    });
  });

  describe('Privacy Tab', () => {
    it('lists a switch for each of the five fields with the current value beside it', async () => {
      window.history.pushState({}, '', '/account?tab=privacy');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText('Profile visibility')).toBeInTheDocument();
      await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(5));
      expect(screen.getByRole('switch', { name: 'Work email visibility' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('switch', { name: 'Mailing address visibility' })).toHaveAttribute(
        'aria-checked',
        'false'
      );
      // The value under the switch comes from the loaded profile.
      expect(await screen.findByText('jdoe@example.com')).toBeInTheDocument();
    });

    it('saves the whole object when one switch is flipped', async () => {
      window.history.pushState({}, '', '/account?tab=privacy');
      renderWithRouter(<UserSettingsPage />);

      await userEvent.setup().click(await screen.findByRole('switch', { name: 'Mailing address visibility' }));

      await waitFor(() =>
        expect(userService.setMyProfileVisibility).toHaveBeenCalledWith({
          email: true,
          personal_email: false,
          phone: true,
          mobile: true,
          address: true,
        })
      );
      expect(await screen.findByText('All changes saved')).toBeInTheDocument();
    });

    // NOTIF2-9: a failed preferences read left both switches showing on, and
    // Save sent them — so a member who had muted texts, and still holds SMS
    // consent, started receiving texts again.
    it('does not offer to save notification preferences it could not load', async () => {
      vi.mocked(userService.getNotificationPreferences).mockRejectedValue(new Error('Network Error'));
      window.history.pushState({}, '', '/account?tab=notifications');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText(/notification settings could not be loaded/i)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Preferences' })).toBeDisabled();
    });

    it('now holds the consents and the data export, which left the Security tab', async () => {
      window.history.pushState({}, '', '/account?tab=privacy');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText('Privacy Choices')).toBeInTheDocument();
      expect(await screen.findByText('Text message notifications')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Download my data' })).toBeInTheDocument();
    });

    describe('Photo use and roster listing are an explicit Yes / No (W59-3)', () => {
      // A checkbox left unticked recorded nothing, so "no" could only be
      // reached by ticking (a yes the consent ledger keeps) and unticking.
      beforeEach(() => {
        vi.mocked(userService.setMyConsent).mockReset();
        vi.mocked(userService.setMyConsent).mockResolvedValue(undefined);
        vi.mocked(userService.getMyConsents).mockResolvedValue([
          { consent_type: 'photo_use', granted: null, updated_at: null },
          { consent_type: 'public_roster_listing', granted: true, updated_at: '2026-10-01T00:00:00Z' },
          { consent_type: 'sms_notifications', granted: true, updated_at: null },
        ]);
      });

      it('records a no on an unanswered choice without ever recording a yes', async () => {
        window.history.pushState({}, '', '/account?tab=privacy');
        renderWithRouter(<UserSettingsPage />);

        const photo = await screen.findByRole('group', { name: /photo use/i });
        expect(within(photo).getByText('(not answered)')).toBeInTheDocument();
        expect(within(photo).getByRole('radio', { name: 'Yes' })).not.toBeChecked();
        expect(within(photo).getByRole('radio', { name: 'No' })).not.toBeChecked();

        await userEvent.setup().click(within(photo).getByRole('radio', { name: 'No' }));

        await waitFor(() => expect(userService.setMyConsent).toHaveBeenCalledWith('photo_use', false));
        expect(userService.setMyConsent).toHaveBeenCalledTimes(1);
        expect(within(photo).getByRole('radio', { name: 'No' })).toBeChecked();
      });

      // App review B21 pass 8 (ORU2-53): the in-flight guard was one slot
      // shared by every consent, so answering a second one re-enabled the
      // first while its save was still running, and a second tap on it sent
      // another first-time save (which the unique index answered with a 500).
      it('holds a consent while its save runs, even when another is answered meanwhile', async () => {
        vi.mocked(userService.setMyConsent).mockImplementation((type: string) =>
          type === 'photo_use' ? new Promise<void>(() => {}) : Promise.resolve()
        );
        window.history.pushState({}, '', '/account?tab=privacy');
        renderWithRouter(<UserSettingsPage />);
        const user = userEvent.setup();

        const photo = await screen.findByRole('group', { name: /photo use/i });
        await user.click(within(photo).getByRole('radio', { name: 'No' }));
        const roster = screen.getByRole('group', { name: /public roster listing/i });
        await user.click(within(roster).getByRole('radio', { name: 'No' }));
        await waitFor(() => expect(userService.setMyConsent).toHaveBeenCalledWith('public_roster_listing', false));
        await waitFor(() => expect(roster).not.toBeDisabled());

        expect(photo).toBeDisabled();
        await user.click(within(photo).getByRole('radio', { name: 'Yes' }));
        expect(vi.mocked(userService.setMyConsent).mock.calls.filter(([type]) => type === 'photo_use')).toHaveLength(1);
      });

      it('shows an answered choice as chosen', async () => {
        window.history.pushState({}, '', '/account?tab=privacy');
        renderWithRouter(<UserSettingsPage />);

        const roster = await screen.findByRole('group', { name: /public roster listing/i });
        expect(within(roster).getByRole('radio', { name: 'Yes' })).toBeChecked();
        expect(within(roster).queryByText('(not answered)')).not.toBeInTheDocument();
      });

      it('leaves the SMS consent as its switch', async () => {
        window.history.pushState({}, '', '/account?tab=privacy');
        renderWithRouter(<UserSettingsPage />);

        expect(await screen.findByRole('checkbox', { name: /text message notifications/i })).toBeChecked();
        expect(screen.queryByRole('group', { name: /text message notifications/i })).not.toBeInTheDocument();
      });
    });

    it('keeps the switches off when the profile behind them could not load', async () => {
      // A member must never enable a field they cannot see: with the profile
      // unknown every row would read "Nothing on file" over a real value.
      vi.mocked(userService.getUserWithRoles).mockRejectedValue(new Error('offline'));
      window.history.pushState({}, '', '/account?tab=privacy');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.queryByRole('switch')).not.toBeInTheDocument();

      vi.mocked(userService.getUserWithRoles).mockResolvedValue(defaultProfile as never);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));

      await waitFor(() => expect(screen.getAllByRole('switch')).toHaveLength(5));
    });

    it('marks a work field the department has switched off for everyone', async () => {
      vi.mocked(userService.checkContactInfoEnabled).mockResolvedValue({
        enabled: true,
        show_email: false,
        show_phone: true,
        show_mobile: true,
      });
      window.history.pushState({}, '', '/account?tab=privacy');
      renderWithRouter(<UserSettingsPage />);

      // The member's email switch is on (the default), so the label beside it
      // must not read "Off for everyone" — it says when it will be shared.
      expect(await screen.findByText('Shared once the department allows it')).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'Work email visibility' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.queryByText('Off for everyone (department setting)')).not.toBeInTheDocument();
    });

    it('leaves the Security tab to two-factor authentication', async () => {
      window.history.pushState({}, '', '/account?tab=security');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText('Two-Factor Authentication')).toBeInTheDocument();
      expect(screen.queryByText('Privacy Choices')).not.toBeInTheDocument();
      expect(screen.queryByText('Download my data')).not.toBeInTheDocument();
    });
  });

  it('should render the page title', () => {
    renderWithRouter(<UserSettingsPage />);

    expect(screen.getByText('My Account')).toBeInTheDocument();
  });

  it('should render all tabs including Emergency Contacts', async () => {
    renderWithRouter(<UserSettingsPage />);

    expect(screen.getByText('Account')).toBeInTheDocument();
    expect(screen.getByText('Password')).toBeInTheDocument();
    expect(screen.getByText('Emergency Contacts')).toBeInTheDocument();
    expect(screen.getByText('Appearance')).toBeInTheDocument();
    expect(await screen.findByText('Notifications')).toBeInTheDocument();
  });

  // W04-11: the member's own name, phone and address fields carried no
  // autocomplete hint, so a browser or assistive tool could not fill them
  // (WCAG 2.2 SC 1.3.5, Identify Input Purpose).
  describe('Account Tab input purpose', () => {
    it("names the purpose of each of the member's own fields", async () => {
      renderWithRouter(<UserSettingsPage />);
      // By label, as a user finds them; each label is the field's own.
      const expected: [RegExp, string][] = [
        [/^first name/i, 'given-name'],
        [/^middle name/i, 'additional-name'],
        [/^last name/i, 'family-name'],
        [/^preferred name/i, 'nickname'],
        [/^phone/i, 'tel'],
        [/^mobile/i, 'mobile tel'],
        [/^street address/i, 'street-address'],
        [/^city/i, 'address-level2'],
        [/^state/i, 'address-level1'],
        [/^zip code/i, 'postal-code'],
      ];
      await screen.findByLabelText(/first name/i);
      for (const [label, token] of expected) {
        expect(screen.getByLabelText(label), String(label)).toHaveAttribute('autocomplete', token);
      }
    });
  });

  describe('preferred name', () => {
    beforeEach(() => {
      mockLoadUser.mockReset();
      vi.mocked(userService.updateUserProfile).mockReset();
      vi.mocked(userService.updateUserProfile).mockImplementation((_id, data) =>
        Promise.resolve({ ...defaultProfile, ...data } as never)
      );
    });

    it('saves the name the member goes by and refreshes the signed-in user', async () => {
      vi.mocked(userService.updateUserProfile).mockImplementation((_id, data) =>
        Promise.resolve({ ...defaultProfile, ...data, display_name: 'Terry Doe' } as never)
      );
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByLabelText('Preferred Name');
      await user.type(input, '  Terry ');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      expect(vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ preferred_name: 'Terry' })
      );
      await waitFor(() => expect(mockLoadUser).toHaveBeenCalled());
    });

    it('sends null, not an empty string, when the box is cleared', async () => {
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        preferred_name: 'Terry',
      } as never);
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByLabelText('Preferred Name');
      await waitFor(() => expect(input).toHaveValue('Terry'));
      await user.clear(input);
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      expect(vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ preferred_name: null })
      );
    });

    // App-review ORU6-F6: every other optional box went out as '' and was
    // stored as an empty string rather than cleared.
    it('sends null for a phone number the member cleared', async () => {
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        phone: '555-0100',
      } as never);
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByDisplayValue('555-0100');
      await user.clear(input);
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      expect(vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ phone: null })
      );
    });
  });

  // Forms review F-2/F-7/F-9: a value the server refuses lands on its field;
  // under the owner's rule (2026-11-05) the rest of the profile still saves.
  describe('server refusals and form behaviour', () => {
    const phoneMessage = 'Enter a phone number using digits, spaces, dashes or parentheses.';

    beforeEach(() => {
      vi.mocked(userService.updateUserProfile).mockReset();
    });

    it('saves everything but the refused field, which stays flagged with the reason', async () => {
      vi.mocked(userService.updateUserProfile)
        .mockRejectedValueOnce({
          response: { status: 422, data: { detail: [{ field: 'mobile', message: phoneMessage }] } },
        })
        .mockImplementation((_id, data) => Promise.resolve({ ...defaultProfile, ...data } as never));
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const mobile = await screen.findByLabelText('Mobile');
      await user.clear(mobile);
      await user.type(mobile, 'call me maybe');
      await user.type(screen.getByLabelText('Middle Name'), 'Quinn');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(2));
      const retried = vi.mocked(userService.updateUserProfile).mock.calls[1]?.[1] ?? {};
      expect(retried).not.toHaveProperty('mobile');
      expect(retried).toEqual(expect.objectContaining({ middle_name: 'Quinn' }));
      await waitFor(() => expect(mobile).toHaveAccessibleDescription(phoneMessage));
      expect(mobile).toHaveAttribute('aria-invalid', 'true');
      expect(mobile).toHaveValue('call me maybe');
      await waitFor(() => expect(mobile).toHaveFocus());
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Profile saved, except mobile'));

      await user.type(mobile, '1');
      expect(mobile).not.toHaveAttribute('aria-invalid');
    });

    it('saves on Enter in a field, and offers autofill hints and the schema limits', async () => {
      vi.mocked(userService.updateUserProfile).mockImplementation((_id, data) =>
        Promise.resolve({ ...defaultProfile, ...data } as never)
      );
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const middle = await screen.findByLabelText('Middle Name');
      expect(screen.getByLabelText(/^First Name/)).toHaveAttribute('autocomplete', 'given-name');
      expect(screen.getByLabelText(/^First Name/)).toHaveAttribute('maxlength', '100');
      expect(screen.getByLabelText('Street Address')).toHaveAttribute('autocomplete', 'street-address');
      expect(screen.getByLabelText('ZIP Code')).toHaveAttribute('autocomplete', 'postal-code');
      expect(screen.getByLabelText('Mobile')).toHaveAttribute('maxlength', '20');

      await user.type(middle, 'Quinn{Enter}');
      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
    });
  });

  // An emptied First Name was saved as "" behind "Profile saved", leaving the
  // member with no name on the roster or on legal records (forms review F-1).
  // Owner rule (2026-11-05): the form still saves with an error; the error is
  // flagged until it is resolved.
  describe('legal name is required', () => {
    beforeEach(() => {
      vi.mocked(userService.updateUserProfile).mockReset();
      // The server keeps a name the request leaves out, as UserUpdate does.
      vi.mocked(userService.updateUserProfile).mockImplementation((_id, data) =>
        Promise.resolve({ ...defaultProfile, ...data } as never)
      );
    });

    it('marks first and last name as required', async () => {
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByLabelText(/^First Name/)).toBeRequired();
      expect(screen.getByLabelText(/^Last Name/)).toBeRequired();
    });

    it.each([
      ['First Name', 'first_name', '', 'John'],
      ['Last Name', 'last_name', '   ', 'Doe'],
    ])('saves the rest and keeps the stored name when %s is blanked', async (label, key, typed, stored) => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByLabelText(new RegExp(`^${label}`));
      await waitFor(() => expect(input).toHaveValue(stored));
      fireEvent.change(input, { target: { value: typed } });
      await user.type(screen.getByLabelText('Middle Name'), 'Quinn');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      const sent = vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1] ?? {};
      expect(sent).not.toHaveProperty(key);
      expect(sent).toEqual(expect.objectContaining({ middle_name: 'Quinn' }));
      await waitFor(() => expect(input).toHaveValue(stored));
      expect(input).not.toHaveAttribute('aria-invalid');
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('was kept'));
    });

    it('flags a name that was never recorded, saves anyway, and keeps it flagged', async () => {
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({ ...defaultProfile, first_name: '' } as never);
      vi.mocked(userService.updateUserProfile).mockImplementation((_id, data) =>
        Promise.resolve({ ...defaultProfile, first_name: '', ...data } as never)
      );
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByLabelText(/^First Name/);
      await waitFor(() => expect(input).toHaveAttribute('aria-invalid', 'true'));
      expect(input).toHaveAccessibleDescription('Enter your first name.');

      await user.type(screen.getByLabelText('Middle Name'), 'Quinn');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      expect(vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1]).not.toHaveProperty('first_name');
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining('first name is still missing'));
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(input).toHaveFocus();

      await user.type(input, 'Jordan');
      expect(input).not.toHaveAttribute('aria-invalid');
    });

    it('sends the trimmed name when it is filled in', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const input = await screen.findByLabelText(/^First Name/);
      await waitFor(() => expect(input).toHaveValue('John'));
      await user.clear(input);
      await user.type(input, '  Johnny ');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(userService.updateUserProfile).toHaveBeenCalledTimes(1));
      expect(vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ first_name: 'Johnny', last_name: 'Doe' })
      );
      expect(toast.success).toHaveBeenCalledWith('Profile saved');
    });
  });

  // Forms review F-2 / F-4: a refused value came back as a toast reading
  // "Mobile: Enter a phone number…", with nothing marked on the field.
  describe('server refusals land on their field', () => {
    beforeEach(() => {
      vi.mocked(userService.updateUserProfile).mockReset();
    });

    it('shows a refused mobile number under Mobile and moves focus there', async () => {
      vi.mocked(userService.updateUserProfile).mockRejectedValue({
        response: {
          status: 422,
          data: {
            detail: [{ field: 'mobile', message: 'Enter a phone number using digits, spaces or dashes.' }],
            code: 'LB-VAL-001',
          },
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const mobile = await screen.findByLabelText('Mobile');
      await user.type(mobile, 'call me maybe');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() =>
        expect(mobile).toHaveAccessibleDescription('Enter a phone number using digits, spaces or dashes.')
      );
      expect(mobile).toHaveAttribute('aria-invalid', 'true');
      await waitFor(() => expect(mobile).toHaveFocus());
      expect(toast.error).toHaveBeenCalledWith('Check the highlighted fields and save again.');

      await user.type(mobile, 'x');
      expect(mobile).not.toHaveAttribute('aria-invalid');
    });

    it('keeps a blank name flagged when the save fails for another reason', async () => {
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({ ...defaultProfile, first_name: '' } as never);
      vi.mocked(userService.updateUserProfile).mockRejectedValue({
        response: {
          status: 422,
          data: { detail: [{ field: 'mobile', message: 'Enter a phone number.' }], code: 'LB-VAL-001' },
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const first = await screen.findByLabelText(/^First Name/);
      await waitFor(() => expect(first).toHaveAttribute('aria-invalid', 'true'));
      await user.type(screen.getByLabelText('Mobile'), 'call me');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      await waitFor(() => expect(screen.getByLabelText('Mobile')).toHaveAttribute('aria-invalid', 'true'));
      expect(first).toHaveAccessibleDescription('Enter your first name.');
    });

    it('shows a refusal the server could not pin on a field, beside the ones it could', async () => {
      vi.mocked(userService.updateUserProfile).mockRejectedValue({
        response: {
          status: 422,
          data: {
            detail: [
              { field: 'mobile', message: 'Enter a phone number.' },
              { field: 'request', message: 'Your profile is locked while an officer edits it.' },
            ],
            code: 'LB-VAL-001',
          },
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.type(await screen.findByLabelText('Mobile'), 'call me');
      await user.click(screen.getByRole('button', { name: 'Save Profile' }));

      expect(await screen.findByText('Your profile is locked while an officer edits it.')).toBeInTheDocument();
    });

    it('limits each field to the length the server stores', async () => {
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByLabelText(/^First Name/)).toHaveAttribute('maxLength', '100');
      expect(screen.getByLabelText('Mobile')).toHaveAttribute('maxLength', '20');
      expect(screen.getByLabelText('Street Address')).toHaveAttribute('maxLength', '255');
      expect(screen.getByLabelText('State')).toHaveAttribute('maxLength', '50');
    });
  });

  it('does not offer an empty profile form when the profile could not be loaded', async () => {
    const user = userEvent.setup();
    vi.mocked(userService.getUserWithRoles).mockRejectedValue(new Error('offline'));
    renderWithRouter(<UserSettingsPage />);

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Profile' })).not.toBeInTheDocument();

    vi.mocked(userService.getUserWithRoles).mockResolvedValue(defaultProfile as never);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByDisplayValue('John')).toBeInTheDocument();
  });

  it('should default to the Account tab', () => {
    renderWithRouter(<UserSettingsPage />);

    expect(screen.getByText('Account Information')).toBeInTheDocument();
  });

  describe('Notifications Tab', () => {
    // Each label pointed at an id its switch did not carry, so a screen reader
    // announced three unnamed switches (workflow review W04).
    it('names every preference switch by its label', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));

      for (const name of ['Email Notifications', 'Event reminders', 'Shift notices']) {
        expect(await screen.findByRole('switch', { name })).toBeInTheDocument();
      }
    });

    it('lists each optional email with its current setting and the ones always sent', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));

      expect(await screen.findByRole('switch', { name: 'Event reminders' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('switch', { name: 'Shift notices' })).toHaveAttribute('aria-checked', 'false');
      const always = screen.getByRole('region', { name: 'Always emailed to you' });
      expect(within(always).getByText('Election ballots')).toBeInTheDocument();
      // Listed, but never as something the member can switch.
      expect(screen.queryByRole('switch', { name: 'Election ballots' })).not.toBeInTheDocument();
    });

    it('saves every per-email choice with the preferences', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));
      await user.click(await screen.findByRole('switch', { name: 'Shift notices' }));
      await user.click(screen.getByRole('button', { name: 'Save Preferences' }));

      await waitFor(() =>
        expect(userService.updateNotificationPreferences).toHaveBeenCalledWith('user-123', {
          email_notifications: true,
          sms_notifications: true,
          email_kinds: { event_reminders: true, shift_notices: true },
        })
      );
    });

    it('greys out the per-email choices while all optional email is off', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));
      await user.click(await screen.findByRole('switch', { name: 'Email Notifications' }));

      const reminders = screen.getByRole('switch', { name: 'Event reminders' });
      expect(reminders).toBeDisabled();
      expect(reminders).toHaveAttribute('aria-checked', 'false');
    });

    it('shows an email the department made required as always sent, not as a choice', async () => {
      vi.mocked(userService.getMyEmailChoices).mockResolvedValue({
        ...emailChoices,
        choices: emailChoices.choices.filter((c) => c.key !== 'shift_notices'),
        always_sent: [...emailChoices.always_sent, 'Shift notices'],
      });
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));

      const always = await screen.findByRole('region', { name: 'Always emailed to you' });
      expect(within(always).getByText('Shift notices')).toBeInTheDocument();
      expect(screen.queryByRole('switch', { name: 'Shift notices' })).not.toBeInTheDocument();
    });

    it('turning off urgent texts withdraws the SMS consent and the preference together', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));

      const smsToggle = await screen.findByRole('switch', {
        name: /urgent text messages/i,
      });
      // Consent granted and preference on, so the add-on reads as on.
      await waitFor(() => expect(smsToggle).toHaveAttribute('aria-checked', 'true'));
      await user.click(smsToggle);

      // Saved on the switch, not deferred to the Save Preferences button —
      // and carrying only the key this switch owns, so it cannot commit
      // unsaved edits sitting in the toggles above it.
      await waitFor(() => expect(userService.setMyConsent).toHaveBeenCalledWith('sms_notifications', false));
      expect(userService.updateNotificationPreferences).toHaveBeenCalledWith('user-123', {
        sms_notifications: false,
      });
    });

    it('grants consent last when enabling, so a half-failed save leaves texts off', async () => {
      // Two requests, no transaction across them. Consent is the gate that
      // opens (the preference defaults to on when unset), so writing it first
      // would let texts start sending to a member the UI just told the save
      // had failed.
      vi.mocked(userService.getMyConsents).mockResolvedValue([
        { consent_type: 'sms_notifications', granted: null, updated_at: null },
      ]);
      const order: string[] = [];
      vi.mocked(userService.updateNotificationPreferences).mockImplementation(() => {
        order.push('preference');
        return Promise.resolve();
      });
      vi.mocked(userService.setMyConsent).mockImplementation(() => {
        order.push('consent');
        return Promise.resolve();
      });

      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);
      await user.click(await screen.findByText('Notifications'));
      await user.click(await screen.findByRole('switch', { name: /urgent text messages/i }));

      await waitFor(() => expect(order).toEqual(['preference', 'consent']));
    });

    it('withdraws consent first when disabling, for the same reason', async () => {
      const order: string[] = [];
      vi.mocked(userService.updateNotificationPreferences).mockImplementation(() => {
        order.push('preference');
        return Promise.resolve();
      });
      vi.mocked(userService.setMyConsent).mockImplementation(() => {
        order.push('consent');
        return Promise.resolve();
      });

      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);
      await user.click(await screen.findByText('Notifications'));
      const smsToggle = await screen.findByRole('switch', { name: /urgent text messages/i });
      await waitFor(() => expect(smsToggle).toHaveAttribute('aria-checked', 'true'));
      await user.click(smsToggle);

      // Revoking consent closes the gate; if the preference write then fails,
      // texts have already stopped.
      await waitFor(() => expect(order).toEqual(['consent', 'preference']));
    });

    it('reads as off until the member grants SMS consent, whatever the stored preference says', async () => {
      // The consent is the gate the backend actually enforces. A preference of
      // true with no consent on record sends nothing, so the switch must not
      // show the member as opted in.
      vi.mocked(userService.getMyConsents).mockResolvedValue([
        { consent_type: 'sms_notifications', granted: null, updated_at: null },
      ]);
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByText('Notifications'));

      const smsToggle = await screen.findByRole('switch', {
        name: /urgent text messages/i,
      });
      expect(smsToggle).toHaveAttribute('aria-checked', 'false');

      await user.click(smsToggle);
      await waitFor(() => expect(userService.setMyConsent).toHaveBeenCalledWith('sms_notifications', true));
    });
  });

  describe('Emergency Contacts Tab', () => {
    it('should show empty state when no contacts exist', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByText('No emergency contacts on file.')).toBeInTheDocument();
      });
    });

    it('should show Add Emergency Contact button in empty state', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });
    });

    it('should add a contact form when Add button is clicked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /add emergency contact/i }));

      expect(screen.getByText('Contact 1')).toBeInTheDocument();
      expect(screen.getByLabelText(/^Name/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Phone/)).toBeInTheDocument();
      expect(screen.getByLabelText(/Relationship/)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Email/)).toBeInTheDocument();
    });

    it('should allow adding multiple contacts', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });

      // Add first contact
      await user.click(screen.getByRole('button', { name: /add emergency contact/i }));
      expect(screen.getByText('Contact 1')).toBeInTheDocument();

      // Add second contact
      await user.click(screen.getByRole('button', { name: /add another contact/i }));
      expect(screen.getByText('Contact 2')).toBeInTheDocument();
    });

    it('should allow removing a contact', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });

      // Add a contact
      await user.click(screen.getByRole('button', { name: /add emergency contact/i }));
      expect(screen.getByText('Contact 1')).toBeInTheDocument();

      // Remove it
      const removeButton = screen.getByRole('button', {
        name: /remove contact 1/i,
      });
      await user.click(removeButton);

      // Should be back to empty state
      expect(screen.getByText('No emergency contacts on file.')).toBeInTheDocument();
    });

    it('should display existing contacts from the profile', async () => {
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        emergency_contacts: [
          {
            name: 'Jane Doe',
            relationship: 'Spouse',
            phone: '555-5678',
            email: 'jane@example.com',
            is_primary: true,
          },
        ],
      } as never);

      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByText('Contact 1')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Jane Doe')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Spouse')).toBeInTheDocument();
        expect(screen.getByDisplayValue('555-5678')).toBeInTheDocument();
        expect(screen.getByDisplayValue('jane@example.com')).toBeInTheDocument();
      });
    });

    it('should show save button when contacts exist', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /add emergency contact/i }));

      expect(screen.getByRole('button', { name: /save emergency contacts/i })).toBeInTheDocument();
    });

    it('should call API when saving contacts', async () => {
      vi.mocked(userService.updateUserProfile).mockResolvedValue({
        ...defaultProfile,
        emergency_contacts: [
          {
            name: 'Jane Doe',
            relationship: '',
            phone: '555-5678',
            email: '',
            is_primary: true,
          },
        ],
      } as never);

      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /add emergency contact/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /add emergency contact/i }));

      // Fill in the form
      await user.type(screen.getByLabelText(/^Name/), ' Jane Doe ');
      await user.type(screen.getByLabelText(/^Relationship/), 'Spouse');
      await user.type(screen.getByLabelText(/^Phone/), '555-5678');

      // Save
      await user.click(screen.getByRole('button', { name: /save emergency contacts/i }));

      // Trimmed, and the blank email left out: the server's EmailStr refuses ''.
      await waitFor(() => {
        expect(userService.updateUserProfile).toHaveBeenCalledWith('user-123', {
          emergency_contacts: [
            {
              name: 'Jane Doe',
              relationship: 'Spouse',
              phone: '555-5678',
              is_primary: true,
            },
          ],
        });
      });
      const sent = vi.mocked(userService.updateUserProfile).mock.calls[0]?.[1];
      expect(sent?.emergency_contacts?.[0]).not.toHaveProperty('email', '');
    });

    // The server requires a relationship; the form marked it optional, so a
    // contact with a name and phone came back as a 422 in schema paths
    // (workflow review W04).
    it('asks for a relationship before saving, instead of sending a contact the server refuses', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      await user.click(screen.getByText('Emergency Contacts'));
      await user.click(await screen.findByRole('button', { name: /add emergency contact/i }));

      await user.type(screen.getByLabelText(/^Name/), 'Jane Doe');
      await user.type(screen.getByLabelText(/^Phone/), '555-5678');
      await user.click(screen.getByRole('button', { name: /save emergency contacts/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Each emergency contact needs a name, relationship and phone number.'
      );
      expect(userService.updateUserProfile).not.toHaveBeenCalled();
    });

    const storedContact = {
      name: 'Jane Doe',
      relationship: 'Spouse',
      phone: '555-0101',
      email: null,
      is_primary: true,
    };

    it('saves the removal of the last contact', async () => {
      const user = userEvent.setup();
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        emergency_contacts: [storedContact],
      } as never);
      vi.mocked(userService.updateUserProfile).mockResolvedValue(defaultProfile as never);
      window.history.pushState({}, '', '/account?tab=emergency');
      renderWithRouter(<UserSettingsPage />);

      await user.click(await screen.findByRole('button', { name: 'Remove contact 1' }));
      expect(screen.getByText(/removed when you save/)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Save Emergency Contacts' }));

      await waitFor(() =>
        expect(userService.updateUserProfile).toHaveBeenCalledWith('user-123', { emergency_contacts: [] })
      );
      expect(await screen.findByText('No emergency contacts on file.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Save Emergency Contacts' })).not.toBeInTheDocument();
    });

    it('keeps one primary contact: ticking another moves it', async () => {
      const user = userEvent.setup();
      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        emergency_contacts: [storedContact, { ...storedContact, name: 'Sam Doe', is_primary: false }],
      } as never);
      window.history.pushState({}, '', '/account?tab=emergency');
      renderWithRouter(<UserSettingsPage />);

      await screen.findByDisplayValue('Sam Doe');
      const [first, second] = screen.getAllByRole('checkbox', { name: 'Primary' });
      await user.click(second as HTMLElement);

      expect(second).toBeChecked();
      expect(first).not.toBeChecked();
    });

    it('offers nothing to edit when the stored contacts could not be loaded', async () => {
      const user = userEvent.setup();
      vi.mocked(userService.getUserWithRoles).mockRejectedValue(new Error('offline'));
      window.history.pushState({}, '', '/account?tab=emergency');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByRole('alert')).toBeInTheDocument();
      expect(screen.queryByText('No emergency contacts on file.')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /add emergency contact/i })).not.toBeInTheDocument();

      vi.mocked(userService.getUserWithRoles).mockResolvedValue({
        ...defaultProfile,
        emergency_contacts: [storedContact],
      } as never);
      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByDisplayValue('Jane Doe')).toBeInTheDocument();
    });

    it('should show description text on the emergency tab', async () => {
      const user = userEvent.setup();
      renderWithRouter(<UserSettingsPage />);

      const emergencyTab = screen.getByText('Emergency Contacts');
      await user.click(emergencyTab);

      await waitFor(() => {
        expect(
          screen.getByText(/Who the department should contact on your behalf in an emergency/)
        ).toBeInTheDocument();
      });
    });
  });

  describe('section selection via ?tab=', () => {
    // renderWithRouter uses BrowserRouter, so the query string comes from
    // window.location — set it before rendering.
    function startAt(url: string): void {
      window.history.pushState({}, '', url);
    }

    it('opens the section named by ?tab= on first render', async () => {
      startAt('/account?tab=app');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText('App Version')).toBeInTheDocument();
    });

    it('follows ?tab= on an in-place navigation, not just on mount', async () => {
      // The update banner links to /account?tab=app from anywhere in the app,
      // including from this page with another section already open. That is a
      // client-side navigation that leaves this component mounted, so reading
      // the parameter once at useState time showed the member the section they
      // were already on and none of the Force refresh controls it promised.
      startAt('/account?tab=security');
      renderWithRouter(
        <>
          <Link to="/account?tab=app">Go to app settings</Link>
          <UserSettingsPage />
        </>
      );

      await waitFor(() => expect(screen.queryByText('App Version')).not.toBeInTheDocument());

      await userEvent.setup().click(screen.getByRole('link', { name: 'Go to app settings' }));

      expect(await screen.findByText('App Version')).toBeInTheDocument();
    });

    it('mirrors a clicked section into ?tab= so returning to it navigates', async () => {
      startAt('/account?tab=app');
      renderWithRouter(<UserSettingsPage />);

      expect(await screen.findByText('App Version')).toBeInTheDocument();
      await userEvent.setup().click(screen.getByText('Emergency Contacts'));

      // Without the mirroring the URL would still read ?tab=app here, and the
      // banner's link back to it would be a no-op navigation that re-selects
      // nothing.
      await waitFor(() => expect(new URLSearchParams(window.location.search).get('tab')).toBe('emergency'));
    });
  });
});
