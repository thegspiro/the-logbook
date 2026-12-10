import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithRouter } from '../../../test/utils';

const getEmergencyContacts = vi.fn();
const createEmergencyContact = vi.fn();
const updateEmergencyContact = vi.fn();

vi.mock('../../../services/api', () => ({
  facilitiesService: {
    getEmergencyContacts: (...args: unknown[]) => getEmergencyContacts(...args) as unknown,
    createEmergencyContact: (...args: unknown[]) => createEmergencyContact(...args) as unknown,
    updateEmergencyContact: (...args: unknown[]) => updateEmergencyContact(...args) as unknown,
    deleteEmergencyContact: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import ContactsSection from './ContactsSection';

const plumber = {
  id: 'c-1',
  facilityId: 'facility-1',
  contactType: 'plumber',
  companyName: 'Ace Plumbing',
  contactName: 'Dana',
  phone: '555-0100',
  altPhone: null,
  email: null,
  serviceContractNumber: null,
  priority: 1,
};

const renderSection = () => renderWithRouter(<ContactsSection facilityId="facility-1" canCreate canEdit canDelete />);

describe('ContactsSection form', () => {
  beforeEach(() => {
    getEmergencyContacts.mockReset();
    getEmergencyContacts.mockResolvedValue([]);
    createEmergencyContact.mockReset();
    createEmergencyContact.mockResolvedValue({});
    updateEmergencyContact.mockReset();
    updateEmergencyContact.mockResolvedValue({});
  });

  it('flags a contact with neither name on the field, and adds nothing', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.click(screen.getByRole('button', { name: 'Save Contact' }));

    expect(screen.getByLabelText('Company Name')).toHaveAccessibleDescription(
      /Enter a company name or a contact name\./
    );
    expect(createEmergencyContact).not.toHaveBeenCalled();
  });

  it('puts a server refusal on its field, announced, and submits on Enter', async () => {
    createEmergencyContact.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'phone', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.type(screen.getByLabelText('Company Name'), 'Ace Plumbing');
    await user.type(screen.getByLabelText('Phone'), '555-0100{Enter}');

    const phone = screen.getByLabelText('Phone');
    await waitFor(() => expect(phone).toHaveAccessibleDescription('Phone is too long — keep it to 50 characters.'));
    expect(phone).toHaveAttribute('maxLength', '50');
  });

  it('saves the rest of an edit and keeps a refused field flagged, open', async () => {
    getEmergencyContacts.mockResolvedValue([plumber]);
    updateEmergencyContact.mockRejectedValueOnce({
      response: { status: 422, data: { detail: [{ field: 'email', message: 'Value is too long.' }] } },
    });
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Edit Ace Plumbing' }));
    await user.type(screen.getByLabelText('Email'), 'dana@ace.test');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateEmergencyContact).toHaveBeenCalledTimes(2));
    expect(updateEmergencyContact.mock.calls[1]?.[1]).not.toHaveProperty('email');
    expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
      'Email is too long — keep it to 200 characters.'
    );
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
  });
});

describe('ContactsSection discarding and priority', () => {
  beforeEach(() => {
    getEmergencyContacts.mockReset();
    getEmergencyContacts.mockResolvedValue([plumber]);
    createEmergencyContact.mockReset();
    createEmergencyContact.mockResolvedValue({});
    updateEmergencyContact.mockReset();
    updateEmergencyContact.mockResolvedValue({});
  });

  it('asks before Cancel discards a typed contact', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.type(screen.getByLabelText('Company Name'), 'Bolt Electric');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Company Name')).toHaveValue('Bolt Electric');
  });

  it('closes a clean form on Cancel without asking', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('button', { name: 'Keep editing' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Company Name')).not.toBeInTheDocument();
  });

  it('asks before Add Contact discards a half-typed contact', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.type(screen.getByLabelText('Company Name'), 'Bolt Electric');
    await user.click(screen.getByRole('button', { name: /Add Contact/ }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Company Name')).toHaveValue('Bolt Electric');
  });

  it('asks before Edit replaces a half-typed contact, and opens the record once discarded', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.type(screen.getByLabelText('Company Name'), 'Bolt Electric');
    await user.click(screen.getByRole('button', { name: 'Edit Ace Plumbing' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Company Name')).toHaveValue('Bolt Electric');

    await user.click(screen.getByRole('button', { name: 'Edit Ace Plumbing' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    expect(screen.getByLabelText('Company Name')).toHaveValue('Ace Plumbing');
  });

  it('flags a blanked priority on edit, keeping the stored one while the rest saves', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: 'Edit Ace Plumbing' }));
    await user.clear(screen.getByLabelText(/Priority/));
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(updateEmergencyContact).toHaveBeenCalledTimes(1));
    expect(updateEmergencyContact.mock.calls[0]?.[1]).not.toHaveProperty('priority');
    expect(updateEmergencyContact.mock.calls[0]?.[1]).toMatchObject({ company_name: 'Ace Plumbing' });
    expect(screen.getByLabelText(/Priority/)).toHaveAccessibleDescription(/Enter a priority of 1 or more\./);
    expect(screen.getByRole('button', { name: 'Save Changes' })).toBeInTheDocument();
  });

  it('refuses a blank priority on a new contact, and adds nothing', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    await user.type(screen.getByLabelText('Company Name'), 'Bolt Electric');
    await user.clear(screen.getByLabelText(/Priority/));
    await user.click(screen.getByRole('button', { name: 'Save Contact' }));

    expect(screen.getByLabelText(/Priority/)).toHaveAccessibleDescription(/Enter a priority of 1 or more\./);
    expect(createEmergencyContact).not.toHaveBeenCalled();
  });

  it('starts a new contact at priority 1, the stored default', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(await screen.findByRole('button', { name: /Add Contact/ }));
    expect(screen.getByLabelText(/Priority/)).toHaveValue(1);
  });

  it('gives the row icon buttons a phone-sized touch target', async () => {
    renderSection();
    expect(await screen.findByRole('button', { name: 'Edit Ace Plumbing' })).toHaveClass('touch-target-phone');
    expect(screen.getByRole('button', { name: 'Delete Ace Plumbing' })).toHaveClass('touch-target-phone');
  });
});

describe('ContactsSection when the load fails', () => {
  beforeEach(() => {
    getEmergencyContacts.mockReset();
    getEmergencyContacts.mockRejectedValueOnce(new Error('Network Error'));
    getEmergencyContacts.mockResolvedValue([plumber]);
  });

  it('says the load failed instead of reading as an empty list, and retries', async () => {
    const user = userEvent.setup();
    renderSection();

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load emergency contacts');
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(/^Emergency Contacts$/);
    expect(screen.queryByText('No emergency contacts recorded.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Ace Plumbing')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Emergency Contacts (1)');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(getEmergencyContacts).toHaveBeenCalledTimes(2);
  });
});
