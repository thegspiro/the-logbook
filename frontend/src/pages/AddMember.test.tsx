/**
 * The membership type chosen when a member is added, and the rank it forbids.
 *
 * Two things this screen got wrong, and the first is why the second mattered:
 * the required-marked Membership Type dropdown was never included in the create
 * payload at all, so every member added here landed as a plain operational
 * regular whatever the operator picked. Gating the rank field on a value the
 * server never heard would have been theatre.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockCreateMember = vi.fn();
const mockGetWelcomeEmailAvailability = vi.fn();
const mockPreviewNextMembershipId = vi.fn();
const mockGetRoles = vi.fn();
const mockGetLocations = vi.fn();

const mockGetTierConfig = vi.fn();

vi.mock('../services/api', () => ({
  userService: {
    createMember: (...args: unknown[]) => mockCreateMember(...args) as unknown,
    getWelcomeEmailAvailability: (...args: unknown[]) => mockGetWelcomeEmailAvailability(...args) as unknown,
  },
  memberStatusService: {
    // The status control reads the members-visible tier names; the fixtures
    // below state a ladder, of which the names endpoint serves ids and names.
    getTierNames: async (...args: unknown[]) => {
      const config = (await mockGetTierConfig(...args)) as { tiers?: { id: string; name: string }[] } | undefined;
      return (config?.tiers ?? []).map(({ id, name }) => ({ id, name }));
    },
  },
  organizationService: {
    previewNextMembershipId: (...args: unknown[]) => mockPreviewNextMembershipId(...args) as unknown,
  },
  roleService: { getRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown },
  locationsService: { getLocations: (...args: unknown[]) => mockGetLocations(...args) as unknown },
}));

vi.mock('../hooks/useRanks', () => ({
  useRanks: () => ({
    rankOptions: [
      { value: 'captain', label: 'Captain' },
      { value: 'firefighter', label: 'Firefighter' },
      { value: 'fire_chief', label: 'Fire Chief', disabled: true },
    ],
    ranks: [],
    loading: false,
    refetch: vi.fn(),
    formatRank: (r: string) => r,
  }),
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

// Which integration types the department has connected.
const mockConnected = new Set<string>();
vi.mock('../hooks/useConnectedIntegrations', () => ({
  useConnectedIntegrations: () => ({
    connected: mockConnected,
    loading: false,
    isConnected: (type: string) => mockConnected.has(type),
  }),
}));

import toast from 'react-hot-toast';

import { renderWithRouter } from '../test/utils';
import AddMember from './AddMember';
import { useAuthStore } from '../stores/authStore';

const rankSelect = () => screen.getByRole('combobox', { name: /^rank$/i });
const classSelect = () => screen.getByRole('combobox', { name: /member class/i });
const statusSelect = () => screen.getByRole('combobox', { name: /membership status/i });

/**
 * Fill every field `validateForm` insists on, so submit actually reaches the API.
 *
 * By placeholder: written when this form's labels were not associated with
 * their controls. They are now (workflow review W08, asserted below), and the
 * placeholders still identify each field.
 */
const fillRequired = async (
  user: ReturnType<typeof userEvent.setup>,
  { membershipNumber = 'FF-001' }: { membershipNumber?: string | null } = {}
) => {
  // Pasted rather than typed: every keystroke re-renders the whole form, and
  // eleven typed fields took 2-3s per test unloaded, so a loaded run (the
  // pre-commit hook runs every related suite at once) crossed the 5s
  // timeout. What these tests assert is the saved payload, not keystrokes.
  const fill = async (field: HTMLElement, value: string) => {
    await user.click(field);
    await user.paste(value);
  };
  const type = (placeholder: string, value: string) => fill(screen.getByPlaceholderText(placeholder), value);
  await type('John', 'Dana');
  await type('Doe', 'Reyes');
  // Null leaves it blank, for a department that auto-assigns numbers. Found by
  // label because its placeholder is the previewed number when there is one.
  if (membershipNumber !== null) {
    await fill(screen.getByLabelText(/^membership number/i), membershipNumber);
  }
  await type('123 Main Street', '1 Main St');
  await type('Springfield', 'Falls Church');
  await type('IL', 'VA');
  await type('62701', '22046');
  await type('john.doe@example.com', 'dreyes@dept.test');
  await type('Jane Doe', 'Sam Reyes');
  await type('Spouse', 'Spouse');
  // The member's primary phone and the emergency contact's share a
  // placeholder; they are the first and second in document order.
  const phones = screen.getAllByPlaceholderText('(555) 123-4567');
  await fill(phones[0] as HTMLElement, '5550100');
  await fill(phones[1] as HTMLElement, '5550101');
};

// These tests type a whole member record a keystroke at a time, which on a
// loaded machine — the pre-commit hook runs the suite beside other work —
// takes longer than the default 5s even though nothing is wrong.
describe('AddMember', { timeout: 20_000 }, () => {
  beforeEach(() => {
    // The form keeps a local draft (forms review F-6); one test's entries
    // must not come back as the next test's restored draft.
    sessionStorage.clear();
    vi.clearAllMocks();
    mockPreviewNextMembershipId.mockResolvedValue({ enabled: false, next_id: null });
    mockGetRoles.mockResolvedValue([]);
    mockGetLocations.mockResolvedValue([]);
    mockCreateMember.mockResolvedValue({ id: 'u1' });
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockConnected.clear();
  });

  it('ties each refusal to its field, announces it, and moves focus to the summary of them', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AddMember />);
    expect(screen.getByRole('heading', { level: 1, name: 'Add New Member' })).toBeInTheDocument();
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    const firstName = screen.getByLabelText(/^First Name/);
    expect(firstName).toHaveAttribute('aria-required', 'true');
    expect(firstName).toHaveAttribute('maxlength', '100');
    // Details about somebody else: the officer's own autofill is not offered (F-9).
    expect(firstName).toHaveAttribute('autocomplete', 'off');
    await user.click(screen.getByRole('button', { name: /save member/i }));

    expect(firstName).toHaveAttribute('aria-invalid', 'true');
    expect(firstName).toHaveAccessibleDescription('First name is required');
    expect(screen.getByRole('alert', { name: 'Fix these before saving' })).toHaveFocus();
    expect(screen.getByLabelText(/^Street Address/)).toHaveAccessibleDescription('Street address is required');
    expect(mockCreateMember).not.toHaveBeenCalled();
  });

  it('puts a server refusal on the field it names, including an emergency contact’s', async () => {
    const user = userEvent.setup();
    mockCreateMember.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          detail: [
            { field: 'address_zip', message: 'Value is too long.' },
            { field: 'emergency_contacts.0.phone', message: 'Value is too long.' },
          ],
        },
      },
    });
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    await fillRequired(user);
    await user.click(screen.getByRole('button', { name: /save member/i }));

    const zip = screen.getByLabelText(/^ZIP Code/);
    await waitFor(() => expect(zip).toHaveAccessibleDescription('Value is too long.'));
    expect(zip).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText(/^Phone/, { selector: '#add-emergencyPhone1' })).toHaveAccessibleDescription(
      'Value is too long.'
    );
    expect(screen.getByRole('alert', { name: 'Fix these before saving' })).toHaveFocus();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('restores a draft of the member’s details, but never their emergency contacts or birth date', async () => {
    const user = userEvent.setup();
    // Drafts are keyed by the signed-in member, so there has to be one.
    useAuthStore.setState({ user: { id: 'officer-1' } as never });
    const view = renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());
    await user.type(screen.getByLabelText(/^First Name/), 'Dana');
    await user.type(screen.getByLabelText(/^City/), 'Falls Church');
    await user.type(screen.getByPlaceholderText('Jane Doe'), 'Sam Reyes');
    await user.type(screen.getByLabelText('Date of Birth'), '1990-04-01');
    view.unmount();

    const stored = Object.keys(sessionStorage)
      .map((key) => sessionStorage.getItem(key) ?? '')
      .join('');
    expect(stored).toContain('Dana');
    expect(stored).not.toContain('Sam Reyes');
    expect(stored).not.toContain('1990-04-01');

    renderWithRouter(<AddMember />);
    expect(await screen.findByText('Restored your unsaved draft.')).toBeInTheDocument();
    expect(screen.getByLabelText(/^First Name/)).toHaveValue('Dana');
    expect(screen.getByLabelText(/^City/)).toHaveValue('Falls Church');
    expect(screen.getByPlaceholderText('Jane Doe')).toHaveValue('');
  });

  it('offers a rank to an operational member', async () => {
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    expect(rankSelect()).toBeEnabled();
  });

  it('explains how rank and position differ, since both carry access', async () => {
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    expect(rankSelect()).toHaveAccessibleDescription(/title in the chain of command/);
    expect(screen.getByRole('combobox', { name: 'Position' })).toHaveAccessibleDescription(
      /Positions decide most of what they can see and do/
    );
  });

  it('disables and explains the rank field once Administrative is chosen', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    await user.selectOptions(rankSelect(), 'captain');
    await user.selectOptions(classSelect(), 'administrative');

    expect(rankSelect()).toBeDisabled();
    expect(rankSelect()).toHaveValue('');
    expect(screen.getByText(/do not hold an operational rank/i)).toBeInTheDocument();
  });

  it('sends the class and status the operator picked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    await fillRequired(user);
    await user.selectOptions(classSelect(), 'administrative');
    await user.selectOptions(statusSelect(), 'life');
    await user.click(screen.getByRole('button', { name: /save member/i }));

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
    const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
    // The pair the fused dropdown could not say: an administrative life member.
    expect(payload.member_class).toBe('administrative');
    expect(payload.member_status).toBe('life');
    expect(payload.rank).toBeUndefined();
  });

  it("offers the department's own tiers as statuses, by name", async () => {
    mockGetTierConfig.mockResolvedValueOnce({
      auto_advance: true,
      tiers: [
        { id: 'active', name: 'Active Member', years_required: 1, sort_order: 1, benefits: {} },
        { id: 'senior', name: 'Senior Member', years_required: 10, sort_order: 2, benefits: {} },
      ],
    });
    const user = userEvent.setup();
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    // The ladder's second rung is the regular status under the tier's name,
    // not a second entry beside it; senior is its own standing.
    const senior = await screen.findByRole('option', { name: 'Senior Member' });
    expect(senior).toHaveValue('senior');
    expect(screen.getByRole('option', { name: 'Active Member' })).toHaveValue('regular');
    expect(screen.queryByRole('option', { name: 'Regular' })).not.toBeInTheDocument();

    await fillRequired(user);
    await user.selectOptions(statusSelect(), 'senior');
    await user.click(screen.getByRole('button', { name: /save member/i }));

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
    const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.member_class).toBe('operational');
    expect(payload.member_status).toBe('senior');
  });

  it('sends the class and status as a pair, with the regular status spelled as the backend stores it', async () => {
    const user = userEvent.setup();
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    await fillRequired(user);
    await user.selectOptions(statusSelect(), 'regular');
    await user.selectOptions(rankSelect(), 'captain');
    await user.click(screen.getByRole('button', { name: /save member/i }));

    await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
    const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.member_class).toBe('operational');
    expect(payload.member_status).toBe('regular');
    expect(payload.rank).toBe('captain');
  });

  describe('when email cannot deliver a temporary password', () => {
    const passwordToggle = () => screen.getByRole('checkbox', { name: /set initial password/i });

    beforeEach(() => {
      mockGetWelcomeEmailAvailability.mockReset();
      mockGetWelcomeEmailAvailability.mockResolvedValue({ available: false });
    });

    it('requires an initial password and says why', async () => {
      renderWithRouter(<AddMember />);

      await waitFor(() => expect(passwordToggle()).toBeChecked());
      expect(passwordToggle()).toBeDisabled();
      expect(screen.getByText(/email isn't set up for this department/i)).toBeInTheDocument();
    });

    it('does not submit without the password', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(passwordToggle()).toBeChecked());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      expect(mockCreateMember).not.toHaveBeenCalled();
    });

    it('sends the password and asks for no welcome email', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(passwordToggle()).toBeChecked());

      await fillRequired(user);
      await user.type(screen.getByPlaceholderText('Minimum 12 characters'), 'Hydrant$Blue947');
      await user.type(screen.getByPlaceholderText(/re-enter|confirm/i), 'Hydrant$Blue947');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.password).toBe('Hydrant$Blue947');
      expect(payload.send_welcome_email).toBe(false);
    });

    it('says when the new member starts not cleared to staff', async () => {
      mockCreateMember.mockResolvedValueOnce({ id: 'new-1', starts_not_cleared: true });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(passwordToggle()).toBeChecked());

      await fillRequired(user);
      await user.type(screen.getByPlaceholderText('Minimum 12 characters'), 'Hydrant$Blue947');
      await user.type(screen.getByPlaceholderText(/re-enter|confirm/i), 'Hydrant$Blue947');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'They start not cleared to staff until their training is complete, and are emailed why.'
        )
      );
    });
  });

  it('leaves the initial password optional when email can deliver one', async () => {
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetWelcomeEmailAvailability).toHaveBeenCalled());

    const toggle = screen.getByRole('checkbox', { name: /set initial password/i });
    expect(toggle).not.toBeChecked();
    expect(toggle).toBeEnabled();
  });

  describe('the optional second emergency contact', () => {
    it('refuses a half-filled one, naming the fields, rather than 422ing the save', async () => {
      // `EmergencyContact` requires name, relationship and phone. Posting a
      // name with an empty relationship failed the whole member creation with
      // a 422 naming a field on a card the form labels "(Optional)".
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.type(screen.getByPlaceholderText('Bob Doe'), 'Alex Reyes');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      expect(mockCreateMember).not.toHaveBeenCalled();
      expect(screen.getByText('Relationship is required')).toBeInTheDocument();
      expect(screen.getByText('Phone is required')).toBeInTheDocument();
    });

    it('sends a complete one', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.type(screen.getByPlaceholderText('Bob Doe'), 'Alex Reyes');
      await user.type(screen.getByPlaceholderText('Parent'), 'Parent');
      // Shared with the member's secondary phone; the emergency one is second.
      const secondaryPhones = screen.getAllByPlaceholderText('(555) 987-6543');
      await user.type(secondaryPhones[1] as HTMLElement, '5550102');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      const contacts = payload.emergency_contacts as Array<Record<string, unknown>>;
      expect(contacts).toHaveLength(2);
      expect(contacts[1]).toMatchObject({ name: 'Alex Reyes', relationship: 'Parent', is_primary: false });
    });

    it('refuses an email-only one rather than discarding the address', async () => {
      // The email was not part of the "did they start filling this in?" check,
      // so a second contact entered as an address alone passed validation and
      // was then dropped: the payload builder keys the whole contact off the
      // name. Typed, accepted, never stored.
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.type(screen.getByPlaceholderText('bob.doe@example.com'), 'alex@dept.test');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      expect(mockCreateMember).not.toHaveBeenCalled();
      expect(screen.getByText('Name is required')).toBeInTheDocument();
    });

    it('still allows leaving it entirely blank', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.emergency_contacts).toHaveLength(1);
    });
  });

  describe('membership number', () => {
    beforeEach(() => {
      mockPreviewNextMembershipId.mockReset();
      mockPreviewNextMembershipId.mockResolvedValue({ enabled: true, next_id: 'FD-0012' });
    });

    it('may be left blank when the department auto-assigns, and is then omitted', async () => {
      // It used to be required regardless, so the typed value always won and
      // the server's counter never issued a number from this screen.
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      expect(await screen.findByText(/leave blank to assign FD-0012 automatically/i)).toBeInTheDocument();

      await fillRequired(user, { membershipNumber: null });
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload).not.toHaveProperty('membership_number');
    });

    it('sends a typed number as a manual override', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await screen.findByText(/leave blank to assign FD-0012 automatically/i);

      await fillRequired(user, { membershipNumber: ' FD-0003 ' });
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.membership_number).toBe('FD-0003');
    });

    it('offers one membership number field, not a second override box', async () => {
      renderWithRouter(<AddMember />);
      await screen.findByText(/leave blank to assign FD-0012 automatically/i);

      expect(screen.getAllByLabelText(/^membership (number|id)/i)).toHaveLength(1);
    });

    it('may be left blank when nothing will be assigned automatically either', async () => {
      mockPreviewNextMembershipId.mockResolvedValue({ enabled: true, next_id: null });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockPreviewNextMembershipId).toHaveBeenCalled());

      await fillRequired(user, { membershipNumber: null });
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      expect(mockCreateMember.mock.calls[0]?.[0]).not.toHaveProperty('membership_number');
    });

    it('says a blank stays blank when nothing will be assigned', async () => {
      mockPreviewNextMembershipId.mockResolvedValue({ enabled: false, next_id: null });
      renderWithRouter(<AddMember />);
      const number = await screen.findByLabelText(/^membership number/i);
      expect(number).toHaveAccessibleDescription(/a blank stays blank/i);
      expect(number).not.toBeRequired();
    });
  });

  // Forms review F-4: an empty save showed a message under every field but
  // tied none of them to its input, and left focus on the button at the
  // bottom of a 30-field form with the first errors out of view.
  describe('saying what is wrong', () => {
    it('lists the missing fields at the top, takes focus there, and ties each message to its field', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await user.click(screen.getByRole('button', { name: /save member/i }));

      const summary = screen.getByRole('alert', { name: 'Fix these before saving' });
      expect(summary).toHaveFocus();
      expect(within(summary).getByRole('link', { name: 'First name: First name is required' })).toHaveAttribute(
        'href',
        '#add-firstName'
      );
      const first = screen.getByLabelText(/^first name/i);
      expect(first).toHaveAttribute('aria-invalid', 'true');
      expect(first).toHaveAttribute('aria-required', 'true');
      expect(first).toHaveAccessibleDescription('First name is required');
      expect(mockCreateMember).not.toHaveBeenCalled();
    });

    it('puts a server refusal on the field it names', async () => {
      mockCreateMember.mockRejectedValue({
        response: {
          status: 422,
          data: { detail: [{ field: 'email', message: 'Enter a valid email address.' }], code: 'LB-VAL-001' },
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      const email = screen.getByPlaceholderText('john.doe@example.com');
      await waitFor(() => expect(email).toHaveAccessibleDescription('Enter a valid email address.'));
      expect(screen.getByRole('alert', { name: 'Fix these before saving' })).toHaveFocus();
    });
  });

  describe('workflow review W08', () => {
    // W08-7: the optional fields overrode form-input's faded placeholder with
    // full-strength muted text, so "Michael", "Terry" and the whole second
    // emergency contact ("Bob Doe", "Parent") read as values already entered.
    it('shows every example in the same faded placeholder style', async () => {
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      const boxes = screen.getAllByRole('textbox');
      expect(boxes.length).toBeGreaterThan(20);
      for (const box of boxes) {
        expect(box).not.toHaveClass('placeholder-theme-text-muted');
      }
    });

    it('names every field by its label', async () => {
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      for (const label of [
        /^first name/i,
        /^last name/i,
        /^membership number/i,
        /^street address/i,
        /^zip code/i,
        /^primary phone/i,
        /^email/i,
      ]) {
        expect(screen.getAllByLabelText(label).length).toBeGreaterThan(0);
      }
    });

    it('offers the starting statuses the server accepts, and no Preferred Contact control', async () => {
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      const status = screen.getByRole('combobox', { name: /^status$/i });
      expect(
        within(status)
          .getAllByRole('option')
          .map((o) => o.textContent)
      ).toEqual(['Active', 'Inactive', 'On Leave']);
      expect(screen.queryByText('Preferred Contact Method')).not.toBeInTheDocument();
    });

    // W08-9: a member added Inactive or On Leave is refused at sign-in
    // ("Account is inactive"), while the form still asks for their password.
    it('says that an inactive or on-leave member cannot sign in', async () => {
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      expect(screen.getByRole('combobox', { name: /^status$/i })).toHaveAccessibleDescription(
        /inactive or on leave cannot sign in until their status is set to active/i
      );
    });

    // W08-1: the status used to be shown and not sent, so "On Leave" created
    // an active member.
    it('sends the status the operator picked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.selectOptions(screen.getByRole('combobox', { name: /^status$/i }), 'leave');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.status).toBe('leave');
    });

    it('sends Active when the status is left alone', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.status).toBe('active');
    });

    it('refuses a password the server would, at the field, and lists the rules', async () => {
      const user = userEvent.setup();
      mockGetWelcomeEmailAvailability.mockResolvedValue({ available: false });
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(screen.getByRole('checkbox', { name: /set initial password/i })).toBeChecked());

      await fillRequired(user);
      await user.type(screen.getByLabelText(/^password\s*\*?$/i), 'Abcdefgh1234!');
      await user.type(screen.getByLabelText(/^confirm password/i), 'Abcdefgh1234!');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      expect(await screen.findByText('Password does not meet every rule listed below')).toBeInTheDocument();
      // W11-12: each rule says in text whether it is met; the icon is hidden.
      const rules = within(screen.getByRole('list', { name: 'Password rules' })).getAllByRole('listitem');
      const rule = (name: string) => rules.find((li) => li.textContent?.endsWith(name));
      expect(rule('No runs like 123, abc or qwerty')).toHaveTextContent('Not met: No runs like 123, abc or qwerty');
      expect(rule('At least 12 characters')).toHaveTextContent('Met: At least 12 characters');
      expect(mockCreateMember).not.toHaveBeenCalled();
    });

    it('builds a username the server accepts from a two-letter mailbox', async () => {
      const user = userEvent.setup();
      mockCreateMember.mockReset();
      mockCreateMember.mockResolvedValue({ id: 'u2' });
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      const email = screen.getByPlaceholderText('john.doe@example.com');
      await user.clear(email);
      await user.type(email, 'jo@dept.test');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      expect((mockCreateMember.mock.calls[0]?.[0] as { username: string }).username).toBe('jo_reyes');
    });

    it('leaves an untouched form without asking about unsaved changes', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByText('Discard new member?')).not.toBeInTheDocument();
    });

    it('takes the next free username when the email-derived one is taken', async () => {
      const user = userEvent.setup();
      mockCreateMember.mockReset();
      mockCreateMember
        .mockRejectedValueOnce({ response: { status: 400, data: { detail: 'Username already exists' } } })
        .mockResolvedValueOnce({ id: 'u2' });
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalledTimes(2));
      expect((mockCreateMember.mock.calls[0]?.[0] as { username: string }).username).toBe('dreyes');
      expect((mockCreateMember.mock.calls[1]?.[0] as { username: string }).username).toBe('dreyes_2');
    });
  });

  describe('preferred name', () => {
    it('sends the name the member goes by, trimmed', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.type(screen.getByLabelText('Preferred Name'), ' Dee ');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.preferred_name).toBe('Dee');
      expect(payload.first_name).toBe('Dana');
    });

    it('omits it when left blank', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.type(screen.getByLabelText('Preferred Name'), '   ');
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      expect(mockCreateMember.mock.calls[0]?.[0]).not.toHaveProperty('preferred_name');
    });
  });

  describe('a directory account', () => {
    it('is not offered while no directory is connected', async () => {
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      expect(screen.queryByRole('checkbox', { name: /create a .* account/i })).not.toBeInTheDocument();
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));
      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.create_directory_account).toBeUndefined();
    });

    it('is offered unticked for the connected directory', async () => {
      mockConnected.add('microsoft-365');
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      const box = screen.getByRole('checkbox', { name: /create a microsoft 365 account/i });
      expect(box).not.toBeChecked();
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));
      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.create_directory_account).toBeUndefined();
    });

    it('asks for the personal email and reports the account when ticked', async () => {
      mockConnected.add('google-workspace');
      mockCreateMember.mockResolvedValue({
        id: 'u1',
        directory_account: {
          provider: 'google',
          provider_name: 'Google Workspace',
          status: 'created',
          email: 'dana.reyes@dept.test',
          credentials_sent: true,
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await user.click(screen.getByRole('checkbox', { name: /create a google workspace account/i }));
      expect(screen.getByLabelText(/^personal email/i)).toBeInTheDocument();
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() => expect(mockCreateMember).toHaveBeenCalled());
      const payload = mockCreateMember.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(payload.create_directory_account).toBe(true);
      expect(payload.email).toBe('dreyes@dept.test');
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'Member added with a Google Workspace account at dana.reyes@dept.test'
        )
      );
    });

    it('says plainly when the member was added but the account was not', async () => {
      mockConnected.add('google-workspace');
      mockCreateMember.mockResolvedValue({
        id: 'u1',
        directory_account: {
          provider: 'google',
          provider_name: 'Google Workspace',
          status: 'failed',
          email: 'dana.reyes@dept.test',
          credentials_sent: false,
          last_error: 'No licenses left.',
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await user.click(screen.getByRole('checkbox', { name: /create a google workspace account/i }));
      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          'Member added, but the Google Workspace account was not created: No licenses left. Retry from their profile.'
        )
      );
    });

    it('reports a link to an account already at the address', async () => {
      mockCreateMember.mockResolvedValue({
        id: 'u1',
        directory_account: {
          provider: 'google',
          provider_name: 'Google Workspace',
          status: 'linked_existing',
          email: 'dreyes@dept.test',
          credentials_sent: false,
        },
      });
      const user = userEvent.setup();
      renderWithRouter(<AddMember />);
      await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

      await fillRequired(user);
      await user.click(screen.getByRole('button', { name: /save member/i }));
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith('Member added and linked to their Google Workspace account')
      );
    });
  });
});

describe('AddMember — the position dropdown', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPreviewNextMembershipId.mockResolvedValue({ enabled: false, next_id: null });
    mockGetLocations.mockResolvedValue([]);
    mockGetWelcomeEmailAvailability.mockReset();
    mockGetWelcomeEmailAvailability.mockResolvedValue({ available: true });
    mockGetTierConfig.mockReset();
    mockGetTierConfig.mockResolvedValue({ auto_advance: true, tiers: [] });
    mockConnected.clear();
  });

  // The seeded Firefighter position sat in this dropdown beside the
  // Firefighter rank in the one above it, and the two did not agree.
  // Choosing one sent a request the server refused, and raised a security alert.
  it('lists a position the officer cannot give, but not as a choice', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-secretary', name: 'Secretary', slug: 'secretary', can_assign: true },
      { id: 'role-treasurer', name: 'Treasurer', slug: 'treasurer', can_assign: false },
    ]);
    renderWithRouter(<AddMember />);

    const position = screen.getByRole('combobox', { name: 'Position' });
    expect(await within(position).findByRole('option', { name: 'Secretary' })).toBeEnabled();
    expect(within(position).getByRole('option', { name: 'Treasurer (grants access you do not have)' })).toBeDisabled();
  });

  it('lists a rank the officer cannot give, but not as a choice', () => {
    renderWithRouter(<AddMember />);

    const rank = screen.getByRole('combobox', { name: 'Rank' });
    expect(within(rank).getByRole('option', { name: 'Captain' })).toBeEnabled();
    expect(within(rank).getByRole('option', { name: 'Fire Chief (grants access you do not have)' })).toBeDisabled();
  });

  it('leaves out the positions that mirror a rank, and says where a rank goes', async () => {
    mockGetRoles.mockResolvedValue([
      { id: 'role-member', name: 'Member', slug: 'member', mirrors_rank: false },
      { id: 'role-firefighter', name: 'Firefighter', slug: 'firefighter', mirrors_rank: true },
      { id: 'role-secretary', name: 'Secretary', slug: 'secretary', mirrors_rank: false },
    ]);
    renderWithRouter(<AddMember />);
    await waitFor(() => expect(mockGetRoles).toHaveBeenCalled());

    const position = screen.getByRole('combobox', { name: 'Position' });
    await waitFor(() => expect(within(position).getByRole('option', { name: 'Secretary' })).toBeInTheDocument());
    expect(within(position).getByRole('option', { name: 'Member' })).toBeInTheDocument();
    expect(within(position).queryByRole('option', { name: 'Firefighter' })).not.toBeInTheDocument();
    expect(position).toHaveAccessibleDescription(/A rank such as Captain or Firefighter is set in the Rank field/);
  });
});
