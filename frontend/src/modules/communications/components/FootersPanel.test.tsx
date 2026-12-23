import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetFooters = vi.fn();
const mockUpdateFooters = vi.fn();

const mockGetProfile = vi.fn();
const mockUpdateContactDetails = vi.fn();
const mockCanManageSettings = vi.fn();

vi.mock('../../../services/api', () => ({
  emailTemplatesService: {
    getFooters: (...args: unknown[]) => mockGetFooters(...args) as unknown,
    updateFooters: (...args: unknown[]) => mockUpdateFooters(...args) as unknown,
  },
  // DepartmentContactCard renders on the same screen; its own behaviour is
  // covered in DepartmentContactCard.test.tsx.
  organizationService: {
    getProfile: (...args: unknown[]) => mockGetProfile(...args) as unknown,
    updateContactDetails: (...args: unknown[]) => mockUpdateContactDetails(...args) as unknown,
  },
}));

vi.mock('../../../stores/authStore', () => ({
  useAuthStore: (selector: (state: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: () => mockCanManageSettings() as boolean }),
}));

// Imported after the mock so the store binds to it.
import FootersPanel from './FootersPanel';
import { useFootersStore } from '../store/footersStore';
import { createMockApiError, renderWithRouter } from '../../../test/utils';
import type { EmailFooter } from '../types';

const makeFooter = (overrides: Partial<EmailFooter> = {}): EmailFooter => ({
  key: 'internal',
  name: 'Internal — members',
  description: 'Routine automated mail to members.',
  lines: ['This is an automated message from {{organization_name}}.'],
  show_contact: true,
  show_phone: true,
  show_email: true,
  show_website: true,
  show_mailing_address: false,
  ...overrides,
});

const library = (footers: EmailFooter[], defaultKey = 'internal', usage: Record<string, number> = {}) => ({
  version: 'v1',
  default_key: defaultKey,
  footers,
  variables: [{ name: 'organization_name', description: 'Organization name' }],
  usage,
  contact_details: {
    phone: '(555) 111-2222',
    email: 'info@example.org',
    website: '',
    mailing_address: '100 Main Street\nFalls Church, VA 22046',
  },
});

describe('FootersPanel', () => {
  beforeEach(() => {
    useFootersStore.setState({
      footers: [],
      defaultKey: '',
      version: '',
      isConflicted: false,
      variables: [],
      usage: {},
      contactDetails: { phone: '', email: '', website: '', mailing_address: '' },
      isLoading: false,
      isSaving: false,
      error: null,
      hasLoaded: false,
    });
    vi.clearAllMocks();
    // The contact card stays loading unless a test opts in, so the footer
    // tests see only the footer controls.
    mockGetProfile.mockReset();
    mockGetProfile.mockReturnValue(new Promise(() => undefined));
    mockUpdateContactDetails.mockReset();
    mockCanManageSettings.mockReset();
    mockCanManageSettings.mockReturnValue(false);
  });

  // App review B10 pass 7, MSG2-17: after a failed load the editor opened
  // empty. Saving it replaced the whole library, so adding one footer deleted
  // every other.
  it('offers no editor when the footers failed to load', async () => {
    mockGetFooters.mockRejectedValue(new Error('Server error'));
    renderWithRouter(<FootersPanel />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('button', { name: /Add a footer/i })).not.toBeInTheDocument();
  });

  it('lists each footer with its lines and marks the default', async () => {
    mockGetFooters.mockResolvedValue(
      library([makeFooter(), makeFooter({ key: 'public', name: 'Public', lines: ['Sent by us.'] })])
    );

    renderWithRouter(<FootersPanel />);

    expect(await screen.findByDisplayValue('Internal — members')).toBeInTheDocument();
    expect(screen.getByDisplayValue('Public')).toBeInTheDocument();
    expect(screen.getByDisplayValue('This is an automated message from {{organization_name}}.')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Make default' })).toBeInTheDocument();
  });

  it('says how many templates close with each footer, so deleting one is an informed choice', async () => {
    mockGetFooters.mockResolvedValue(
      library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })], 'internal', {
        internal: 30,
        public: 1,
      })
    );

    renderWithRouter(<FootersPanel />);

    expect(await screen.findByText('30 templates close with this footer.')).toBeInTheDocument();
    expect(screen.getByText('1 template closes with this footer.')).toBeInTheDocument();
  });

  it('refuses to save a duplicate key rather than letting the backend reject it', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })]));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Public');

    // By its current value rather than by index — the label reads "Key" on
    // every card, so an index would silently follow a reordering.
    const secondKeyInput = screen.getByDisplayValue('public');
    await user.clear(secondKeyInput);
    await user.type(secondKeyInput, 'internal');

    // Flagged on both cards — neither one is "the" duplicate.
    expect(await screen.findAllByText('Another footer already uses this key.')).toHaveLength(2);
    // Save stays pressable and refuses, rather than sitting greyed out with no word why (forms review F-3).
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(mockUpdateFooters).not.toHaveBeenCalled();
  });

  it('rejects a key the backend pattern would not accept', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter()]));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Internal — members');

    const keyInput = screen.getByLabelText('Key');
    await user.clear(keyInput);
    await user.type(keyInput, 'Not A Key');

    expect(await screen.findByText(/lowercase letters/i)).toBeInTheDocument();
    expect(keyInput).toHaveAccessibleDescription(expect.stringMatching(/lowercase letters/i) as string);
    await user.click(screen.getByRole('button', { name: /save/i }));
    expect(mockUpdateFooters).not.toHaveBeenCalled();
    await waitFor(() => expect(keyInput).toHaveFocus());
  });

  it('puts a refusal of one footer on that card and field', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })]));
    mockUpdateFooters.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'footers.1.lines.0', message: 'Value is too long.' }] } },
    });

    renderWithRouter(<FootersPanel />);
    const name = await screen.findByDisplayValue('Public');
    await user.type(name, ' mail');
    await user.click(screen.getByRole('button', { name: /save/i }));

    const [, secondLines] = await screen.findAllByRole('group', { name: 'Lines' });
    await waitFor(() =>
      expect(secondLines).toHaveAccessibleDescription('A line is too long — keep it to 300 characters.')
    );
  });

  it('names a blank footer name on its field instead of greying out Save', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter()]));

    renderWithRouter(<FootersPanel />);
    const name = await screen.findByDisplayValue('Internal — members');
    await user.clear(name);
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(screen.getByRole('textbox', { name: 'Footer name' })).toHaveAccessibleDescription('Name this footer.');
    expect(mockUpdateFooters).not.toHaveBeenCalled();
  });

  it('saves the whole library, default included', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })]));
    mockUpdateFooters.mockResolvedValue(library([makeFooter()], 'public'));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Public');

    await user.click(screen.getByRole('button', { name: 'Make default' }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
    const payload = mockUpdateFooters.mock.calls[0]?.[0] as {
      version: string;
      default_key: string;
      footers: EmailFooter[];
    };
    expect(payload.version).toBe('v1');
    expect(payload.default_key).toBe('public');
    expect(payload.footers).toHaveLength(2);
  });

  it('keeps the edits on screen when somebody else saved first, and loads the latest on request', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockReset();
    mockGetFooters.mockResolvedValue(library([makeFooter()]));
    mockUpdateFooters.mockReset();
    mockUpdateFooters.mockRejectedValue(createMockApiError('Someone else saved the footers', 409));

    renderWithRouter(<FootersPanel />);
    const name = await screen.findByDisplayValue('Internal — members');
    await user.clear(name);
    await user.type(name, 'My wording');
    await user.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Someone else saved the footers');
    expect(screen.getByDisplayValue('My wording')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled();

    mockGetFooters.mockResolvedValue({ ...library([makeFooter({ name: 'Their wording' })]), version: 'v2' });
    await user.click(screen.getByRole('button', { name: 'Load the latest' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Load the latest' }));

    expect(await screen.findByDisplayValue('Their wording')).toBeInTheDocument();
    // The cached copy is the one the refused save was made from.
    expect(mockGetFooters).toHaveBeenLastCalledWith({ fresh: true });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(useFootersStore.getState().version).toBe('v2');
  });

  it('keeps the default pointing at a footer whose key was renamed', async () => {
    // Otherwise the save is rejected for naming a footer that no longer exists.
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(library([makeFooter()]));
    mockUpdateFooters.mockResolvedValue(library([makeFooter({ key: 'members' })], 'members'));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Internal — members');

    const keyInput = screen.getByLabelText('Key');
    await user.clear(keyInput);
    await user.type(keyInput, 'members');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
    const payload = mockUpdateFooters.mock.calls[0]?.[0] as { default_key: string };
    expect(payload.default_key).toBe('members');
  });

  it('says which templates lose their footer when a used key is changed', async () => {
    // Templates find their footer by key, so a renamed one is a missing one.
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(
      library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })], 'internal', { internal: 30, public: 2 })
    );
    mockUpdateFooters.mockResolvedValue(library([makeFooter(), makeFooter({ key: 'community', name: 'Public' })]));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Public');
    const keyInput = screen.getByDisplayValue('public');
    await user.clear(keyInput);
    await user.type(keyInput, 'community');
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(
      await screen.findByText(/2 templates close with "public".*they will fall back to the default footer/)
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Go back' }));
    expect(mockUpdateFooters).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /save/i }));
    await user.click(await screen.findByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
  });

  it('does not ask again about a footer whose deletion was confirmed', async () => {
    const user = userEvent.setup();
    mockGetFooters.mockResolvedValue(
      library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })], 'internal', { internal: 30, public: 2 })
    );
    mockUpdateFooters.mockResolvedValue(library([makeFooter()]));

    renderWithRouter(<FootersPanel />);
    await user.click(await screen.findByRole('button', { name: 'Delete footer Public' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
  });

  it('will not let the default footer be deleted', async () => {
    mockGetFooters.mockResolvedValue(library([makeFooter(), makeFooter({ key: 'public', name: 'Public' })]));

    renderWithRouter(<FootersPanel />);
    await screen.findByDisplayValue('Public');

    expect(screen.getByRole('button', { name: 'Delete footer Internal — members' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete footer Public' })).toBeEnabled();
  });

  describe('contact details', () => {
    it('shows which phone, email and address the footer would print', async () => {
      mockGetFooters.mockResolvedValue(library([makeFooter()]));

      renderWithRouter(<FootersPanel />);

      expect(await screen.findByText('(555) 111-2222')).toBeInTheDocument();
      expect(screen.getByText('info@example.org')).toBeInTheDocument();
      expect(screen.getByText(/100 Main Street/)).toBeInTheDocument();
    });

    it('says when a detail is not set, so ticking it would print nothing', async () => {
      mockGetFooters.mockResolvedValue(library([makeFooter()]));

      renderWithRouter(<FootersPanel />);

      // Accessible name is the label's whole text, so the note is part of it.
      expect(
        await screen.findByRole('checkbox', { name: /website\s*not set, so it will not appear/i })
      ).toBeInTheDocument();
      expect(screen.getAllByText('Not set, so it will not appear')).toHaveLength(1);
    });

    it('saves email and website without the phone', async () => {
      const user = userEvent.setup();
      mockGetFooters.mockResolvedValue(library([makeFooter()]));
      mockUpdateFooters.mockResolvedValue(library([makeFooter({ show_phone: false })]));

      renderWithRouter(<FootersPanel />);

      await user.click(await screen.findByRole('checkbox', { name: /phone/i }));
      await user.click(screen.getByRole('button', { name: /save/i }));

      await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
      const payload = mockUpdateFooters.mock.calls[0]?.[0] as { footers: EmailFooter[] };
      expect(payload.footers[0]).toMatchObject({
        show_phone: false,
        show_email: true,
        show_website: true,
        show_contact: true,
      });
    });

    it('turns the combined switch off once every part is off', async () => {
      const user = userEvent.setup();
      mockGetFooters.mockResolvedValue(library([makeFooter({ show_email: false, show_website: false })]));
      mockUpdateFooters.mockResolvedValue(library([makeFooter()]));

      renderWithRouter(<FootersPanel />);

      await user.click(await screen.findByRole('checkbox', { name: /phone/i }));
      await user.click(screen.getByRole('button', { name: /save/i }));

      await waitFor(() => expect(mockUpdateFooters).toHaveBeenCalledTimes(1));
      const payload = mockUpdateFooters.mock.calls[0]?.[0] as { footers: EmailFooter[] };
      expect(payload.footers[0]).toMatchObject({ show_phone: false, show_contact: false });
    });
  });

  it('refreshes the values beside the boxes after the contact details are saved, keeping unsaved footer edits', async () => {
    const user = userEvent.setup();
    const org = {
      name: 'Dept',
      timezone: 'America/New_York',
      phone: '(555) 111-2222',
      email: 'info@example.org',
      website: '',
      county: '',
      short_name: '',
      founded_year: null,
      logo: null,
      mailing_address: { line1: '100 Main Street', line2: '', city: 'Falls Church', state: 'VA', zip: '22046' },
      physical_address_same: true,
      physical_address: { line1: '', line2: '', city: '', state: '', zip: '' },
    };
    mockCanManageSettings.mockReturnValue(true);
    mockGetProfile.mockResolvedValue(org);
    mockUpdateContactDetails.mockResolvedValue({ ...org, phone: '(555) 999-0000' });
    const before = library([makeFooter()]);
    mockGetFooters.mockResolvedValueOnce(before).mockResolvedValueOnce({
      ...before,
      contact_details: { ...before.contact_details, phone: '(555) 999-0000' },
    });

    renderWithRouter(<FootersPanel />);

    const name = await screen.findByDisplayValue('Internal — members');
    await user.clear(name);
    await user.type(name, 'Members');

    const phone = await screen.findByLabelText('Phone', { selector: 'input[type="tel"]' });
    await user.clear(phone);
    await user.type(phone, '(555) 999-0000');
    await user.click(screen.getByRole('button', { name: 'Save contact details' }));

    expect(await screen.findByRole('checkbox', { name: /phone\s*\(555\) 999-0000/i })).toBeInTheDocument();
    expect(screen.getByDisplayValue('Members')).toBeInTheDocument();
    expect(mockGetFooters).toHaveBeenCalledTimes(2);
  });
});
