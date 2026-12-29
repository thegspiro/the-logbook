/**
 * W21-5: the template action that calls DELETE only deactivates the template
 * (the backend soft-deletes), so it is labelled Deactivate and its dialog no
 * longer claims the action cannot be undone.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockGetTemplates = vi.fn();
const mockDeleteTemplate = vi.fn();
const mockCreateTemplate = vi.fn();
const mockUpdateTemplate = vi.fn();
const mockGetTemplateStarters = vi.fn();
const mockAddTemplateStarter = vi.fn();

vi.mock('../services/api', () => ({
  eventService: {
    getTemplates: (...a: unknown[]) => mockGetTemplates(...a) as unknown,
    deleteTemplate: (...a: unknown[]) => mockDeleteTemplate(...a) as unknown,
    updateTemplate: (...a: unknown[]) => mockUpdateTemplate(...a) as unknown,
    createTemplate: (...a: unknown[]) => mockCreateTemplate(...a) as unknown,
    getTemplateStarters: (...a: unknown[]) => mockGetTemplateStarters(...a) as unknown,
    addTemplateStarter: (...a: unknown[]) => mockAddTemplateStarter(...a) as unknown,
    // The form's category and member type lists; it opens without them.
    getVisibleEventTypesWithCategories: () => Promise.reject(new Error('unavailable')),
  },
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import EventTemplatesPage from './EventTemplatesPage';
import { renderWithRouter } from '../test/utils';
import { useAuthStore } from '../stores/authStore';
import toast from 'react-hot-toast';

// The starter gallery is optional; every block but its own runs without it.
beforeEach(() => {
  mockGetTemplateStarters.mockReset();
  mockGetTemplateStarters.mockResolvedValue([]);
  mockAddTemplateStarter.mockReset();
  mockUpdateTemplate.mockReset();
});

const base = {
  organization_id: 'org-1',
  event_type: 'training',
  requires_rsvp: false,
  is_mandatory: false,
  allow_guests: false,
  require_checkout: false,
  send_reminders: false,
  reminder_target: 'none',
  reminder_schedule: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
};

const active = { ...base, id: 't-1', name: 'Monthly Drill', is_active: true };
const inactive = { ...base, id: 't-2', name: 'Old Format', is_active: false };

describe('EventTemplatesPage deactivate action (W21-5)', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([active, inactive]);
    mockDeleteTemplate.mockReset();
    mockDeleteTemplate.mockResolvedValue(undefined);
  });

  it('labels the action Deactivate and does not say it cannot be undone', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventTemplatesPage />);

    await user.click(await screen.findByRole('button', { name: 'Deactivate Monthly Drill…' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Deactivate Template')).toBeInTheDocument();
    expect(within(dialog).getByText(/reactivate it at any time/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/undo/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Delete/ })).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    expect(mockDeleteTemplate).toHaveBeenCalledWith('t-1');
  });

  it('is not offered on a template that is already inactive', async () => {
    renderWithRouter(<EventTemplatesPage />);

    expect(await screen.findByText('Old Format')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deactivate Old Format…' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Activate Old Format' })).toBeInTheDocument();
  });
});

// Forms review F-3: the page caught every failed save and toasted it behind
// the dialog, so the form's own field-level handling never ran.
describe('EventTemplatesPage failed save', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([active]);
    mockCreateTemplate.mockReset();
    mockCreateTemplate.mockRejectedValue({
      response: { status: 422, data: { detail: [{ field: 'name', message: 'Value is too long.' }] } },
    });
  });

  it('puts a refused name on the field, in the dialog that stays open', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventTemplatesPage />);
    await screen.findByText('Monthly Drill');
    await user.click(screen.getAllByRole('button', { name: /new template|create template/i })[0] as HTMLElement);
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByRole('textbox', { name: /^Template Name/ }), 'Probe');

    await user.click(within(dialog).getByRole('button', { name: 'Create Template' }));

    expect(
      await within(dialog).findByRole('textbox', { name: /^Template Name/, description: 'Value is too long.' })
    ).toHaveFocus();
  });
});

// The owner's single-save rule: an edit with a refused field saves the rest,
// and the dialog stays open on the flagged field instead of closing over it.
describe('EventTemplatesPage edit saved around a refused field', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    // Not a training template, which would read the Course Library.
    mockGetTemplates.mockResolvedValue([{ ...active, event_type: 'business_meeting' }]);
    mockUpdateTemplate.mockResolvedValue(active);
    vi.mocked(toast.success).mockClear();
  });

  it('keeps the dialog open on the blank name, with the rest saved', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventTemplatesPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit Monthly Drill' }));
    const dialog = await screen.findByRole('dialog');
    await user.clear(within(dialog).getByRole('textbox', { name: /^Template Name/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Update Template' }));

    await waitFor(() => expect(mockUpdateTemplate).toHaveBeenCalledTimes(1));
    expect(mockUpdateTemplate.mock.calls[0]?.[1]).not.toHaveProperty('name');
    expect(await within(dialog).findByText(/Template saved, except template name/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('EventTemplatesPage header', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    // An events manager: the viewer for whom the old trail linked Events
    // Administration, and for whom it must now be absent.
    useAuthStore.setState({ user: { id: 'u1', permissions: ['events.manage'] } as never, isAuthenticated: true });
  });

  afterEach(() => {
    useAuthStore.setState({ user: null, isAuthenticated: false });
  });

  it('keeps the Events strip and title when the templates cannot be loaded', async () => {
    mockGetTemplates.mockRejectedValue(new Error('offline'));
    renderWithRouter(<EventTemplatesPage />);

    expect(await screen.findByText('Try again')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Events sections' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Event Templates' })).toBeInTheDocument();
  });

  it('draws the administration trail, not one through Events Administration: the strip says it is a section of Events', async () => {
    mockGetTemplates.mockResolvedValue([]);
    window.history.pushState({}, '', '/events/templates');
    renderWithRouter(<EventTemplatesPage />);

    expect(await screen.findByText('No templates yet')).toBeInTheDocument();
    const sections = screen.getByRole('navigation', { name: 'Events sections' });
    expect(within(sections).getByRole('link', { name: 'Event Templates' })).toHaveAttribute('aria-current', 'page');
    // An officer page: the trail opens at Administration like every admin page
    // (owner decision, 2026-12-14), and runs through Events, not its hub.
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByText('Administration')).toBeInTheDocument();
    expect(within(trail).getByRole('link', { name: 'Events' })).toHaveAttribute('href', '/events');
    expect(within(trail).queryByRole('link', { name: 'Events Administration' })).not.toBeInTheDocument();
  });
});

// Owner request 2026-12-11: ready-made outreach templates a manager adds with
// one click, each carrying a volunteer signup sheet.
describe('EventTemplatesPage starter templates', () => {
  const tour = {
    key: 'station_tour',
    name: 'Station Tour',
    description: 'A group visits the station.',
    event_type: 'public_education',
    default_duration_minutes: 60,
    staffing_roles: [
      { role: 'tour_guide', count: 2, essential: true },
      { role: 'greeter', count: 1, essential: false },
    ],
    roles_summary: '2 × Tour Guide, 1 × Greeter (optional)',
    unavailable_roles: [],
    already_added: false,
  };
  const cpr = {
    key: 'cpr_class',
    name: 'CPR Class',
    description: 'A hands-only CPR class.',
    event_type: 'public_education',
    default_duration_minutes: 180,
    staffing_roles: [{ role: 'educator', count: 2, essential: true }],
    roles_summary: '2 × Educator',
    unavailable_roles: ['Medic'],
    already_added: false,
  };
  const added = {
    ...base,
    id: 't-9',
    name: 'Station Tour',
    event_type: 'public_education',
    is_active: true,
    staffing_roles: tour.staffing_roles,
  };

  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
    mockGetTemplateStarters.mockResolvedValue([tour, cpr]);
    vi.mocked(toast.success).mockReset();
    vi.mocked(toast.error).mockReset();
  });

  it('offers each starter with its length, its roles and what it leaves out', async () => {
    renderWithRouter(<EventTemplatesPage />);

    const gallery = await screen.findByRole('region', { name: 'Starter templates' });
    expect(within(gallery).getByRole('heading', { level: 3, name: 'Station Tour' })).toBeInTheDocument();
    expect(within(gallery).getByText('2 × Tour Guide, 1 × Greeter (optional)')).toBeInTheDocument();
    expect(within(gallery).getByText('60 min')).toBeInTheDocument();
    expect(within(gallery).getByText('Leaves out Medic, which is not in your outreach roles.')).toBeInTheDocument();
  });

  it('adds a starter by its key, then shows it among the templates', async () => {
    const user = userEvent.setup();
    mockAddTemplateStarter.mockResolvedValue(added);
    renderWithRouter(<EventTemplatesPage />);
    const add = await screen.findByRole('button', { name: 'Add Station Tour to your templates' });
    mockGetTemplates.mockResolvedValue([added]);
    mockGetTemplateStarters.mockResolvedValue([{ ...tour, already_added: true }, cpr]);

    await user.click(add);

    expect(mockAddTemplateStarter).toHaveBeenCalledWith('station_tour');
    expect(await screen.findByText('In your templates')).toBeInTheDocument();
    expect(toast.success).toHaveBeenCalledWith('Station Tour added to your templates');
    expect(screen.queryByRole('button', { name: 'Add Station Tour to your templates' })).not.toBeInTheDocument();
    // The department's own copy says how many people its sheet asks for.
    expect(screen.getByText('Signup sheet for 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add CPR Class to your templates' })).toBeInTheDocument();
  });

  it("reports the server's reason when a starter cannot be added", async () => {
    const user = userEvent.setup();
    mockAddTemplateStarter.mockRejectedValue({
      response: { status: 400, data: { detail: 'None of the roles this template suggests are configured.' } },
    });
    renderWithRouter(<EventTemplatesPage />);

    await user.click(await screen.findByRole('button', { name: 'Add CPR Class to your templates' }));

    await vi.waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('None of the roles this template suggests are configured.')
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add CPR Class to your templates' })).toBeEnabled();
  });

  // Review finding 2026-12-11: the gallery kept an Add button from before a
  // template of the starter's name was reactivated, and adding made a second.
  it('reads the starters again when a template is activated', async () => {
    const user = userEvent.setup();
    const dormant = { ...base, id: 't-8', name: 'Station Tour', event_type: 'public_education', is_active: false };
    mockGetTemplates.mockResolvedValue([dormant]);
    mockUpdateTemplate.mockResolvedValue({ ...dormant, is_active: true });
    renderWithRouter(<EventTemplatesPage />);
    await screen.findByRole('button', { name: 'Add Station Tour to your templates' });
    mockGetTemplateStarters.mockResolvedValue([{ ...tour, already_added: true }, cpr]);

    await user.click(screen.getByRole('button', { name: 'Activate Station Tour' }));

    expect(await screen.findByText('In your templates')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add Station Tour to your templates' })).not.toBeInTheDocument();
  });

  it('shows the lists as they now are when the server says a starter is already there', async () => {
    const user = userEvent.setup();
    mockAddTemplateStarter.mockRejectedValue({
      response: { status: 409, data: { detail: 'Station Tour is already in your templates.' } },
    });
    renderWithRouter(<EventTemplatesPage />);
    const add = await screen.findByRole('button', { name: 'Add Station Tour to your templates' });
    mockGetTemplateStarters.mockResolvedValue([{ ...tour, already_added: true }, cpr]);

    await user.click(add);

    expect(await screen.findByText('In your templates')).toBeInTheDocument();
    expect(toast.error).toHaveBeenCalledWith('Station Tour is already in your templates.');
  });

  it('is the plain template list when the starters cannot be read', async () => {
    mockGetTemplateStarters.mockRejectedValue(new Error('offline'));
    renderWithRouter(<EventTemplatesPage />);

    expect(await screen.findByText('No templates yet')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Starter templates' })).not.toBeInTheDocument();
  });
});

describe('EventTemplatesPage keeps what is typed', () => {
  beforeEach(() => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([active, inactive]);
  });

  it('asks before closing a form that has been typed in', async () => {
    const user = userEvent.setup();
    renderWithRouter(<EventTemplatesPage />);
    await screen.findByText('Monthly Drill');
    await user.click(screen.getByRole('button', { name: /New Template/ }));
    await user.type(await screen.findByLabelText(/template name/i), 'Awards dinner');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(await screen.findByText('Discard your changes?')).toBeInTheDocument();
    expect(screen.getByLabelText(/template name/i)).toHaveValue('Awards dinner');
  });

  it("gives the server's reason when a template cannot be switched", async () => {
    mockUpdateTemplate.mockRejectedValue({ response: { status: 400, data: { detail: 'Pick a room first' } } });
    const user = userEvent.setup();
    renderWithRouter(<EventTemplatesPage />);

    await user.click(await screen.findByRole('button', { name: /^(Activate|Reactivate) Old Format/ }));

    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith('Pick a room first'));
  });
});
