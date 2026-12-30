/**
 * The panel holds the scheduling notification settings each sender reads.
 * Six preset switches used to sit above them, storing `schedule_change` rules
 * nothing consulted (W36-1, CLAUDE.md pitfall 19); they were removed, and
 * these cases keep them gone and keep the remaining settings saving.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetSettings = vi.fn();
const mockUpdateSettings = vi.fn();
const mockToastError = vi.fn();
const mockGetMaintenanceTypes = vi.fn();

vi.mock('../../../services/api', () => ({
  organizationService: {
    getSettings: (...a: unknown[]) => mockGetSettings(...a) as unknown,
    updateSettings: (...a: unknown[]) => mockUpdateSettings(...a) as unknown,
  },
}));

vi.mock('@/modules/apparatus/services/api', () => ({
  apparatusMaintenanceTypeService: {
    getMaintenanceTypes: (...a: unknown[]) => mockGetMaintenanceTypes(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: (...a: unknown[]) => mockToastError(...a) as unknown },
}));

// Imported after the mocks so the panel picks them up.
import { SchedulingNotificationsPanel } from './SchedulingNotificationsPanel';

// Every block renders the whole panel, and with it the repair type select,
// so the list it loads is reset here for all of them (Pitfall #28).
beforeEach(() => {
  mockGetMaintenanceTypes.mockReset();
  mockGetMaintenanceTypes.mockResolvedValue([
    { id: 'mt-repair', name: 'Repair', isActive: true },
    { id: 'mt-pm', name: 'Preventive', isActive: true },
  ]);
});

describe('SchedulingNotificationsPanel', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({});
    mockUpdateSettings.mockReset();
    mockUpdateSettings.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('offers no switch for a notice it cannot silence', async () => {
    render(<SchedulingNotificationsPanel />);

    expect(await screen.findByText('Enable decline/drop notifications')).toBeInTheDocument();
    for (const name of [
      'New Assignment',
      'Assignment Confirmed',
      'Assignment Declined',
      'Time-Off Approved',
      'Swap Request',
      'Understaffed Shift',
    ]) {
      expect(screen.queryByRole('switch', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByText(/Not in effect yet/)).not.toBeInTheDocument();
  });

  it('saves the decline alert switch to the organization settings', async () => {
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    const checkbox = await screen.findByRole('checkbox', { name: 'Enable decline/drop notifications' });
    expect(checkbox).toBeChecked();
    await user.click(checkbox);

    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({
        scheduling: expect.objectContaining({ notify_on_decline: false }) as unknown,
      })
    );
  });

  it('tells the officer when a save fails', async () => {
    const user = userEvent.setup();
    mockUpdateSettings.mockRejectedValue(new Error('Service unavailable'));
    render(<SchedulingNotificationsPanel />);

    await user.click(await screen.findByRole('checkbox', { name: 'Enable decline/drop notifications' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Service unavailable'));
  });
});

describe('SchedulingNotificationsPanel — start-of-shift reminder email default', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockUpdateSettings.mockReset();
    mockUpdateSettings.mockResolvedValue({});
  });

  const reminderEmailBox = async () => {
    const section = await screen.findByRole('region', { name: 'Start-of-Shift Reminders' });
    return within(section).getByRole('checkbox', { name: 'Also send email notification' });
  };

  // The reminder sender emails unless send_email is explicitly false, so a
  // department that never saved this panel must see the box ticked.
  it('shows reminder emails as on when the department never saved the panel', async () => {
    mockGetSettings.mockResolvedValue({});
    render(<SchedulingNotificationsPanel />);

    expect(await reminderEmailBox()).toBeChecked();
  });

  it('shows reminder emails as off once the department turned them off', async () => {
    mockGetSettings.mockResolvedValue({ shift_reminders: { enabled: true, send_email: false } });
    render(<SchedulingNotificationsPanel />);

    await waitFor(async () => expect(await reminderEmailBox()).not.toBeChecked());
  });
});

// Forms review: "Add" took whatever was typed — "bob" went onto the
// department's CC list and was saved at once. The hook computed a validation
// error that nothing showed, and the box was labelled only by its placeholder.
describe('SchedulingNotificationsPanel — CC addresses', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({});
    mockUpdateSettings.mockReset();
    mockUpdateSettings.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('refuses something that is not an address, and says so on the field', async () => {
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    // Only the reminder section's email starts on, so its box is the one shown.
    const input = await screen.findByLabelText('CC additional email addresses');
    await user.type(input, 'bob{Enter}');

    expect(input).toHaveAccessibleDescription('Enter a full email address, like name@example.com.');
    expect(input).toHaveValue('bob');
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('adds a real address and names the button that removes it', async () => {
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    // Only the reminder section's email starts on, so its box is the one shown.
    const input = await screen.findByLabelText('CC additional email addresses');
    await user.type(input, 'chief@dept.org{Enter}');

    await waitFor(() => expect(mockUpdateSettings).toHaveBeenCalledTimes(1));
    expect(JSON.stringify(mockUpdateSettings.mock.calls[0]?.[0])).toContain('"cc_emails":["chief@dept.org"]');
    expect(await screen.findByRole('button', { name: 'Remove chief@dept.org' })).toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  // The section's fieldset is disabled while it saves (NOTIF2-28), and a
  // browser drops focus from a control that becomes disabled. The officer
  // adding a second address had to click back into the box after every one.
  it('gives the box its focus back once the address is saved', async () => {
    let release: (value: unknown) => void = () => undefined;
    mockUpdateSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    const input = await screen.findByLabelText('CC additional email addresses');
    await user.type(input, 'chief@dept.org{Enter}');
    await waitFor(() => expect(input).toBeDisabled());
    // A browser moves focus to the body when the focused control becomes
    // disabled; jsdom keeps it where it was, so do what the browser does.
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');
    expect(input).not.toHaveFocus();

    release({});
    await waitFor(() => expect(input).toHaveFocus());
  });

  it('leaves focus alone when a save the box did not start finishes', async () => {
    let release: (value: unknown) => void = () => undefined;
    mockUpdateSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    const input = await screen.findByLabelText('CC additional email addresses');
    // A refused address starts no save, so it must not arm the next one.
    await user.type(input, 'bob{Enter}');
    await user.selectOptions(screen.getByLabelText('How long before the shift starts:'), '2');
    await waitFor(() => expect(input).toBeDisabled());
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.removeAttribute('tabindex');

    release({});
    await waitFor(() => expect(input).toBeEnabled());
    expect(input).not.toHaveFocus();
  });

  it('offers no control to save when the settings failed to load', async () => {
    // Defaults on screen after a failed read are not what is stored, and one
    // click used to save a whole section of them over it.
    mockGetSettings.mockRejectedValue(new Error('500'));
    render(<SchedulingNotificationsPanel />);

    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Enable decline/drop notifications' })).toBeNull();
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('loads the settings again from Try again', async () => {
    mockGetSettings.mockRejectedValueOnce(new Error('500'));
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('checkbox', { name: 'Enable decline/drop notifications' })).toBeInTheDocument();
    expect(mockGetSettings).toHaveBeenCalledTimes(2);
  });
});

// NOTIF2-28: each save sends the whole section, built from the state the last
// save wrote. A second change made while the first was in flight was built
// from that stale state, so it put back what the first had just removed.
describe('SchedulingNotificationsPanel — a change made while a save is in flight', () => {
  // The decline section's role row comes first; the equipment alerts' second.
  const roleButton = (name: string, section: 0 | 1 = 0, pressed?: boolean) => {
    const found = screen.getAllByRole('button', { name, ...(pressed === undefined ? {} : { pressed }) })[section];
    if (!found) throw new Error(`No ${name} role button in section ${section}`);
    return found;
  };

  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({});
    mockUpdateSettings.mockReset();
    mockUpdateSettings.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it('cannot overwrite the first change with stale settings', async () => {
    let release: (value: unknown) => void = () => undefined;
    mockUpdateSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        })
    );
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    await screen.findByText('Enable decline/drop notifications');
    await user.click(roleButton('Chief'));
    await user.click(roleButton('Lieutenant'));

    // Every call made, whichever lands last, must keep the chief off.
    for (const [payload] of mockUpdateSettings.mock.calls as [{ scheduling: { notify_roles: string[] } }][]) {
      expect(payload.scheduling.notify_roles).not.toContain('chief');
    }
    expect(roleButton('Lieutenant')).toBeDisabled();

    release({});
    await waitFor(() => expect(roleButton('Chief')).toBeEnabled());
    await user.click(roleButton('Lieutenant'));

    await waitFor(() => expect(mockUpdateSettings).toHaveBeenCalledTimes(2));
    expect(mockUpdateSettings).toHaveBeenLastCalledWith({
      scheduling: expect.objectContaining({ notify_roles: ['deputy_chief', 'captain', 'lieutenant'] }) as unknown,
    });
  });

  it('names each role button as a toggle, and as a button that submits nothing', async () => {
    render(<SchedulingNotificationsPanel />);
    await screen.findByText('Notify on equipment check failure');

    for (const section of [0, 1] as const) {
      expect(roleButton('Chief', section, true)).toHaveAttribute('type', 'button');
      expect(roleButton('Lieutenant', section, false)).toHaveAttribute('type', 'button');
    }
  });
});

describe('SchedulingNotificationsPanel — repair type', () => {
  beforeEach(() => {
    mockGetSettings.mockReset();
    mockGetSettings.mockResolvedValue({});
    mockUpdateSettings.mockReset();
    mockUpdateSettings.mockResolvedValue({});
    mockToastError.mockReset();
  });

  it("lists the department's maintenance types and saves the one chosen", async () => {
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    const select = await screen.findByRole('combobox', { name: 'Repair type' });
    await screen.findByRole('option', { name: 'Repair' });
    expect(select).toHaveValue('');
    await user.selectOptions(select, 'mt-repair');

    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({
        equipment_check_alerts: expect.objectContaining({ repair_maintenance_type_id: 'mt-repair' }) as unknown,
      })
    );
  });

  it('shows the stored type and clears it with an explicit null', async () => {
    mockGetSettings.mockResolvedValue({ equipment_check_alerts: { repair_maintenance_type_id: 'mt-pm' } });
    const user = userEvent.setup();
    render(<SchedulingNotificationsPanel />);

    const select = await screen.findByRole('combobox', { name: 'Repair type' });
    await waitFor(() => expect(select).toHaveValue('mt-pm'));
    await user.selectOptions(select, '');

    await waitFor(() =>
      expect(mockUpdateSettings).toHaveBeenCalledWith({
        equipment_check_alerts: expect.objectContaining({ repair_maintenance_type_id: null }) as unknown,
      })
    );
  });

  it('says so when the maintenance types cannot be loaded', async () => {
    mockGetMaintenanceTypes.mockRejectedValue(new Error('Forbidden'));
    render(<SchedulingNotificationsPanel />);

    expect(await screen.findByText(/maintenance types could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Repair type' })).not.toBeInTheDocument();
  });
});
