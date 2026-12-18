import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PublicRequestsOverview from './PublicRequestsOverview';
import type { EventModuleSettings } from '../../types/event';

const settingsWithLead = (days: number) =>
  ({
    request_pipeline: {
      accept_public_requests: true,
      min_lead_time_days: days,
      default_assignee_id: null,
      email_triggers: {},
      tasks: [],
    },
    outreach_event_types: [],
    outreach_roles: [],
  }) as unknown as EventModuleSettings;

const onUpdateLeadTime = vi.fn();

const renderOverview = (days = 21, saving = false) =>
  render(
    <PublicRequestsOverview
      settings={settingsWithLead(days)}
      saving={saving}
      members={[]}
      emailTemplates={[]}
      eventRequestForms={[]}
      loadingForms={false}
      onToggleAcceptPublicRequests={vi.fn()}
      onUpdateLeadTime={onUpdateLeadTime}
      onGoToPage={vi.fn()}
      onOpenRequests={vi.fn()}
    />
  );

describe('PublicRequestsOverview — minimum lead time', () => {
  beforeEach(() => {
    onUpdateLeadTime.mockReset();
  });

  it('saves nothing while the number is being typed', async () => {
    const user = userEvent.setup();
    renderOverview();
    const input = screen.getByLabelText('Minimum Lead Time');

    await user.clear(input);
    await user.type(input, '30');

    expect(input).toHaveValue(30);
    expect(onUpdateLeadTime).not.toHaveBeenCalled();
  });

  it('saves the finished number once, on leaving the box', async () => {
    const user = userEvent.setup();
    renderOverview();
    const input = screen.getByLabelText('Minimum Lead Time');

    await user.clear(input);
    await user.type(input, '30');
    await user.tab();

    expect(onUpdateLeadTime).toHaveBeenCalledTimes(1);
    expect(onUpdateLeadTime).toHaveBeenCalledWith(30);
  });

  it('saves on Enter', async () => {
    const user = userEvent.setup();
    renderOverview();
    const input = screen.getByLabelText('Minimum Lead Time');

    await user.clear(input);
    await user.type(input, '7{Enter}');

    expect(onUpdateLeadTime).toHaveBeenCalledTimes(1);
    expect(onUpdateLeadTime).toHaveBeenCalledWith(7);
  });

  it('can be emptied on the way to a new number, and says what it needs', async () => {
    const user = userEvent.setup();
    renderOverview();
    const input = screen.getByLabelText('Minimum Lead Time');

    await user.clear(input);
    await user.tab();

    expect(input).toHaveValue(null);
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole number from 0 to 365.');
    expect(onUpdateLeadTime).not.toHaveBeenCalled();
  });

  it('cannot be edited while a save is in flight, so the answer cannot overwrite newer typing', () => {
    renderOverview(21, true);

    expect(screen.getByLabelText('Minimum Lead Time')).toBeDisabled();
  });

  it('does not save a number left as it was', async () => {
    const user = userEvent.setup();
    renderOverview();

    await user.click(screen.getByLabelText('Minimum Lead Time'));
    await user.tab();

    expect(onUpdateLeadTime).not.toHaveBeenCalled();
  });

  it('counts the weeks from the number in the box', async () => {
    const user = userEvent.setup();
    renderOverview(21);
    expect(screen.getByText(/3 weeks/)).toBeInTheDocument();

    const input = screen.getByLabelText('Minimum Lead Time');
    await user.clear(input);
    await user.type(input, '28');

    expect(screen.getByText(/4 weeks/)).toBeInTheDocument();
  });
});
