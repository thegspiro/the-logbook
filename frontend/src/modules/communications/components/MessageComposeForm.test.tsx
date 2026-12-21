import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMockApiError } from '../../../test/utils';

const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockGetRoles = vi.fn();
const mockGetUsers = vi.fn();

vi.mock('../../../services/api', () => ({
  messagesService: {
    createMessage: (...args: unknown[]) => mockCreate(...args) as unknown,
    updateMessage: (...args: unknown[]) => mockUpdate(...args) as unknown,
    getAvailableRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
  },
  userService: {
    getUsers: (...args: unknown[]) => mockGetUsers(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

import MessageComposeForm from './MessageComposeForm';

describe('MessageComposeForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetRoles.mockResolvedValue([{ id: 'role-officer', name: 'Officer', slug: 'officer' }]);
    mockGetUsers.mockResolvedValue([]);
    mockCreate.mockResolvedValue({ id: 'm1' });
    mockUpdate.mockResolvedValue({ id: 'm1' });
  });

  it('targets roles by id, matching the backend contract', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<MessageComposeForm onSaved={onSaved} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), 'Safety bulletin');
    await user.type(screen.getByLabelText(/^Message/), 'Please review.');
    await user.selectOptions(screen.getByLabelText('Audience'), 'roles');

    // Role checkbox (labeled by name) appears once getAvailableRoles resolves.
    const officer = await screen.findByLabelText('Officer');
    await user.click(officer);
    await user.click(screen.getByRole('button', { name: /post message/i }));

    await waitFor(() => expect(mockCreate.mock.calls.length).toBe(1));
    const payload = mockCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.target_type).toBe('roles');
    // The role *id* is sent (rename-safe), not the name or slug.
    expect(payload.target_roles).toEqual(['role-officer']);
    expect(onSaved.mock.calls.length).toBe(1);
  });

  it('omits target lists when audience is everyone', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), 'All hands');
    await user.type(screen.getByLabelText(/^Message/), 'Body');
    await user.click(screen.getByRole('button', { name: /post message/i }));

    await waitFor(() => expect(mockCreate.mock.calls.length).toBe(1));
    const payload = mockCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.target_type).toBe('all');
    expect(payload.target_roles).toBeUndefined();
    expect(payload.target_statuses).toBeUndefined();
    expect(payload.target_member_ids).toBeUndefined();
  });

  it('blocks submit when a role audience has no selection', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), 'Untargeted');
    await user.type(screen.getByLabelText(/^Message/), 'Body');
    await user.selectOptions(screen.getByLabelText('Audience'), 'roles');
    await user.click(screen.getByRole('button', { name: /post message/i }));

    // The refusal is on the audience list it belongs to (forms review F-3).
    expect(await screen.findByRole('group', { name: 'Roles' })).toHaveAccessibleDescription(
      'Select at least one role to target.'
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('puts a server refusal on the title, not the API key in a banner, and posts nothing', async () => {
    const user = userEvent.setup();
    mockCreate.mockReset();
    mockCreate.mockRejectedValue({
      response: {
        status: 422,
        data: { detail: [{ field: 'title', message: 'String should have at most 500 characters' }] },
      },
    });
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Message/), 'Body');
    await user.type(screen.getByLabelText(/^Title/), 'All hands{Enter}');

    const title = screen.getByLabelText(/^Title/);
    await waitFor(() => expect(title).toHaveAccessibleDescription('Title is too long — keep it to 500 characters.'));
    expect(title).toHaveAttribute('aria-invalid', 'true');
    expect(title).toHaveAttribute('maxLength', '500');
    expect(screen.queryByText(/\btitle:/)).not.toBeInTheDocument();
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('on edit, saves the rest without a refused field and stays open with it flagged', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: { status: 422, data: { detail: [{ field: 'expires_at', message: 'Invalid date format.' }] } },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          id: 'm1',
          organization_id: 'org1',
          title: 'Original',
          body: 'Original body',
          priority: 'normal',
          target_type: 'all',
          is_pinned: false,
          is_active: true,
          is_persistent: false,
          requires_acknowledgment: false,
        }}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    await user.click(screen.getByRole('button', { name: /save changes/i }));

    const expires = screen.getByLabelText('Expires (optional)');
    await waitFor(() => expect(expires).toHaveAccessibleDescription('Expiry needs a valid date.'));
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    const retried = mockUpdate.mock.calls[1]?.[1] as Record<string, unknown>;
    expect('expires_at' in retried).toBe(false);
    expect(retried.title).toBe('Original');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(/Saved, except the field flagged below/);
  });

  it('sends scheduled_at (as a UTC instant) when a schedule time is set', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), 'Drill reminder');
    await user.type(screen.getByLabelText(/^Message/), 'Tower drill tomorrow.');
    // datetime-local is set directly; typing char-by-char is unreliable in jsdom.
    fireEvent.change(screen.getByLabelText('Schedule for later (optional)'), {
      target: { value: '2099-01-01T09:00' },
    });
    await user.click(screen.getByRole('button', { name: /schedule message/i }));

    await waitFor(() => expect(mockCreate.mock.calls.length).toBe(1));
    const payload = mockCreate.mock.calls[0]?.[0] as Record<string, unknown>;
    // A UTC ISO instant is sent, not the raw local input value.
    expect(payload.scheduled_at).toEqual(expect.stringContaining('Z'));
  });

  it('edits an existing message via updateMessage, clearing stale targeting', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(
      <MessageComposeForm
        message={{
          id: 'm1',
          organization_id: 'org1',
          title: 'Original',
          body: 'Original body',
          priority: 'normal',
          target_type: 'roles',
          target_roles: ['role-officer'],
          is_pinned: false,
          is_active: true,
          is_persistent: false,
          requires_acknowledgment: false,
        }}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    // Pre-filled from the message being edited.
    expect(screen.getByLabelText(/^Title/)).toHaveValue('Original');
    // Switch audience back to everyone.
    await user.selectOptions(screen.getByLabelText('Audience'), 'all');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate.mock.calls.length).toBe(1));
    expect(mockCreate).not.toHaveBeenCalled();
    const [id, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(id).toBe('m1');
    expect(payload.target_type).toBe('all');
    // Stale role targeting is explicitly cleared, not left behind.
    expect(payload.target_roles).toBeNull();
    expect(onSaved.mock.calls.length).toBe(1);
  });
});

// Workflow review W55.
describe('MessageComposeForm when the server refuses', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([{ id: 'u1', first_name: 'Jordan', last_name: 'Avery', status: 'active' }]);
    mockCreate.mockReset();
    mockCreate.mockRejectedValue(createMockApiError('The expiry time must be in the future'));
  });

  // "Unable to post the message. Try again." sent the officer round the same
  // failure; the server had said exactly what to change.
  it("shows the server's reason, not a bare retry", async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.type(screen.getByLabelText(/^Title/), 'Hose test');
    await user.type(screen.getByLabelText(/^Message/), 'Saturday.');
    await user.click(screen.getByRole('button', { name: /post message/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The expiry time must be in the future');
  });

  it('labels the member search', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Audience'), 'members');

    expect(screen.getByRole('textbox', { name: 'Search members' })).toBeInTheDocument();
  });
});

// A role deleted, or a member removed, after the message was written left its
// id in the stored audience: invisible here, sent back on every save, and
// refused by the server, so even a title fix could not be saved.
describe('MessageComposeForm editing a message whose audience has since gone', () => {
  const storedMessage = {
    id: 'm1',
    organization_id: 'org1',
    title: 'Original',
    body: 'Original body',
    priority: 'normal',
    is_pinned: false,
    is_active: true,
    is_persistent: false,
    requires_acknowledgment: false,
  } as const;

  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([{ id: 'role-officer', name: 'Officer', slug: 'officer' }]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([{ id: 'u1', first_name: 'Jordan', last_name: 'Avery', status: 'active' }]);
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({ id: 'm1' });
    mockCreate.mockReset();
  });

  it('does not send a deleted role back, and keeps a legacy name as its id', async () => {
    const user = userEvent.setup();
    render(
      <MessageComposeForm
        message={{ ...storedMessage, target_type: 'roles', target_roles: ['role-deleted', 'Officer'] }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(await screen.findByLabelText('Officer')).toBeChecked();
    await user.clear(screen.getByLabelText(/^Title/));
    await user.type(screen.getByLabelText(/^Title/), 'Renamed');
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate.mock.calls.length).toBe(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.title).toBe('Renamed');
    expect(payload.target_roles).toEqual(['role-officer']);
  });

  // The member list leaves former members out for an author without
  // members.manage, so a saved recipient missing from it is usually somebody
  // who left. A title-only edit must not quietly take them off the audience;
  // the server drops an id whose account is gone.
  it('keeps a saved recipient the member list does not hold, as a former member', async () => {
    const user = userEvent.setup();
    render(
      <MessageComposeForm
        message={{ ...storedMessage, target_type: 'members', target_member_ids: ['u1', 'u-removed'] }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(await screen.findByText('Members (2 selected)')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Former member' })).toBeChecked();
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate.mock.calls.length).toBe(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.target_member_ids).toEqual(['u1', 'u-removed']);
  });

  // The server refuses an audience of nobody but deleted accounts as a field
  // error; the edit saves everything else and flags the audience.
  it('saves the rest of an edit when the server refuses the audience', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{ ...storedMessage, target_type: 'members', target_member_ids: ['u-removed'] }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    await user.click(await screen.findByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    expect(mockUpdate.mock.calls.length).toBe(2);
    const [, retry] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(retry).toHaveProperty('title');
    expect(retry).not.toHaveProperty('target_type');
    expect(retry).not.toHaveProperty('target_member_ids');
  });

  // Clearing the schedule publishes the message; a partial save after the
  // audience is refused must not publish it to the stored audience.
  it('keeps the message scheduled when the server refuses the audience', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          ...storedMessage,
          target_type: 'members',
          target_member_ids: ['u-removed'],
          scheduled_at: '2099-01-01T14:00:00Z',
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(await screen.findByLabelText('Schedule for later (optional)'), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    const [, first] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(first).toHaveProperty('scheduled_at', null);
    const [, retry] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(retry).toHaveProperty('title');
    expect(retry).not.toHaveProperty('scheduled_at');
  });

  it('still saves a postponed schedule when the server refuses the audience', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          ...storedMessage,
          target_type: 'members',
          target_member_ids: ['u-removed'],
          scheduled_at: '2099-01-01T14:00:00Z',
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(await screen.findByLabelText('Schedule for later (optional)'), {
      target: { value: '2099-01-02T09:00' },
    });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    const [, retry] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(retry.scheduled_at).toEqual(expect.stringContaining('Z'));
  });

  it('holds back an earlier schedule when the server refuses the audience', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          ...storedMessage,
          target_type: 'members',
          target_member_ids: ['u-removed'],
          scheduled_at: '2099-01-02T14:00:00Z',
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(await screen.findByLabelText('Schedule for later (optional)'), {
      target: { value: '2099-01-01T09:00' },
    });
    // Valid only with the new, earlier send time.
    fireEvent.change(screen.getByLabelText(/^Expires/), { target: { value: '2099-01-01T12:00' } });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    const [, retry] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(retry).toHaveProperty('title');
    expect(retry).not.toHaveProperty('scheduled_at');
    expect(retry).not.toHaveProperty('expires_at');
    expect(screen.getByText('Not saved: the send time is held until the audience is fixed.')).toBeInTheDocument();
    expect(screen.getByText('Not saved: this expiry is before the send time that was kept.')).toBeInTheDocument();
  });

  it('still saves a cleared expiry when an earlier schedule is held back', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          ...storedMessage,
          target_type: 'members',
          target_member_ids: ['u-removed'],
          scheduled_at: '2099-01-02T14:00:00Z',
          expires_at: '2099-01-03T14:00:00Z',
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    fireEvent.change(await screen.findByLabelText('Schedule for later (optional)'), {
      target: { value: '2099-01-01T09:00' },
    });
    fireEvent.change(screen.getByLabelText(/^Expires/), { target: { value: '' } });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    const [, retry] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(retry).not.toHaveProperty('scheduled_at');
    expect(retry).toHaveProperty('expires_at', null);
  });

  it('sends a restored original time after a partial save postponed the message', async () => {
    const user = userEvent.setup();
    mockUpdate.mockReset();
    mockUpdate
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ field: 'target_member_ids', message: 'At least one target member is required' }] },
        },
      })
      .mockResolvedValue({ id: 'm1' });
    render(
      <MessageComposeForm
        message={{
          ...storedMessage,
          target_type: 'members',
          target_member_ids: ['u1', 'u-removed'],
          scheduled_at: '2099-01-01T14:00:00Z',
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    const schedule = await screen.findByLabelText('Schedule for later (optional)');
    const original = (schedule as HTMLInputElement).value;

    fireEvent.change(schedule, { target: { value: '2099-01-03T09:00' } });
    await user.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('At least one target member is required')).toBeInTheDocument();
    const [, postponed] = mockUpdate.mock.calls[1] as [string, Record<string, unknown>];
    expect(postponed.scheduled_at).toEqual(expect.stringContaining('Z'));

    fireEvent.change(schedule, { target: { value: original } });
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate.mock.calls.length).toBe(3));
    const [, restored] = mockUpdate.mock.calls[2] as [string, Record<string, unknown>];
    expect(restored.scheduled_at).toEqual(expect.stringContaining('Z'));
  });

  it('lets the author untick a former member the list does not hold', async () => {
    const user = userEvent.setup();
    render(
      <MessageComposeForm
        message={{ ...storedMessage, target_type: 'members', target_member_ids: ['u1', 'u-removed'] }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    await user.click(await screen.findByRole('checkbox', { name: 'Former member' }));
    expect(screen.getByText('Members (1 selected)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /save changes/i }));

    await waitFor(() => expect(mockUpdate.mock.calls.length).toBe(1));
    const [, payload] = mockUpdate.mock.calls[0] as [string, Record<string, unknown>];
    expect(payload.target_member_ids).toEqual(['u1']);
  });
});

describe('MessageComposeForm targeting specific members', () => {
  beforeEach(() => {
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([]);
    mockGetUsers.mockReset();
    mockGetUsers.mockResolvedValue([
      { id: 'u1', first_name: 'Jordan', last_name: 'Avery', status: 'active' },
      { id: 'u2', first_name: 'Lee', last_name: 'Park', status: 'archived' },
    ]);
    mockUpdate.mockReset();
    mockUpdate.mockResolvedValue({ id: 'm1' });
  });

  it('does not offer a former member', async () => {
    const user = userEvent.setup();
    render(<MessageComposeForm onSaved={vi.fn()} onCancel={vi.fn()} />);

    await user.selectOptions(screen.getByLabelText('Audience'), 'members');

    expect(await screen.findByRole('checkbox', { name: /Jordan Avery/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Lee Park/ })).not.toBeInTheDocument();
  });

  it('keeps a former member already in the audience listed, ticked and marked', async () => {
    render(
      <MessageComposeForm
        message={{
          id: 'm1',
          organization_id: 'org1',
          title: 'Original',
          body: 'Original body',
          priority: 'normal',
          is_pinned: false,
          is_active: true,
          is_persistent: false,
          requires_acknowledgment: false,
          target_type: 'members',
          target_member_ids: ['u2'],
        }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(await screen.findByRole('checkbox', { name: 'Lee Park (former member)' })).toBeChecked();
  });
});
