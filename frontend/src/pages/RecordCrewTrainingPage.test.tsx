import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getCrewRecordingContext = vi.fn();
const getCrewShiftOptions = vi.fn();
const recordCrewTraining = vi.fn();
const getConfig = vi.fn();
const getCategories = vi.fn();
const getCourses = vi.fn();
const getRequirementsEnhanced = vi.fn();

vi.mock('../services/api', () => ({
  trainingSubmissionService: {
    getCrewRecordingContext: (...args: unknown[]) => getCrewRecordingContext(...args) as unknown,
    getCrewShiftOptions: (...args: unknown[]) => getCrewShiftOptions(...args) as unknown,
    recordCrewTraining: (...args: unknown[]) => recordCrewTraining(...args) as unknown,
    getConfig: (...args: unknown[]) => getConfig(...args) as unknown,
  },
  trainingService: {
    getCategories: (...args: unknown[]) => getCategories(...args) as unknown,
    getCourses: (...args: unknown[]) => getCourses(...args) as unknown,
  },
  trainingProgramService: {
    getRequirementsEnhanced: (...args: unknown[]) => getRequirementsEnhanced(...args) as unknown,
  },
}));

vi.mock('../stores/authStore', () => ({
  useAuthStore: vi.fn((selector: (state: { user: { id: string } }) => unknown) => selector({ user: { id: 'me' } })),
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import RecordCrewTrainingPage from './RecordCrewTrainingPage';

const MEMBERS = [
  { id: 'me', name: 'Lee Crew' },
  { id: 'ana', name: 'Ana Crew' },
  { id: 'ben', name: 'Ben Crew' },
  { id: 'cal', name: 'Cal Crew' },
];

describe('RecordCrewTrainingPage', () => {
  beforeEach(() => {
    getCrewRecordingContext.mockReset();
    getCrewRecordingContext.mockResolvedValue({ can_record: true, members: MEMBERS });
    getCrewShiftOptions.mockReset();
    getCrewShiftOptions.mockResolvedValue([]);
    recordCrewTraining.mockReset();
    recordCrewTraining.mockResolvedValue({ crew_batch_id: 'batch-1', submissions: [{}, {}, {}] });
    getConfig.mockReset();
    getConfig.mockResolvedValue({ require_approval: true, field_config: {}, allowed_training_types: null });
    getCategories.mockReset();
    getCategories.mockResolvedValue([]);
    getCourses.mockReset();
    getCourses.mockResolvedValue([{ id: 'c1', name: 'Hose Advancement', active: true }]);
    getRequirementsEnhanced.mockReset();
    getRequirementsEnhanced.mockResolvedValue([
      { id: 'r1', name: 'Annual Hazmat Refresher', active: true },
      { id: 'r2', name: 'Retired Requirement', active: false },
    ]);
  });

  it('explains itself to a member who cannot serve as a shift officer', async () => {
    getCrewRecordingContext.mockResolvedValue({ can_record: false, members: [] });
    renderWithRouter(<RecordCrewTrainingPage />);

    expect(await screen.findByText('Shift officers only')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
    expect(getConfig).not.toHaveBeenCalled();
  });

  it('says so when the department takes none of the types a crew can record', async () => {
    getConfig.mockResolvedValue({
      require_approval: true,
      field_config: {},
      allowed_training_types: ['certification'],
    });
    renderWithRouter(<RecordCrewTrainingPage />);

    expect(await screen.findByText('Crew training is turned off')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
  });

  it('suggests active course and requirement names for the topic', async () => {
    renderWithRouter(<RecordCrewTrainingPage />);
    const topic = await screen.findByLabelText<HTMLInputElement>(/Topic/);

    // A datalist's options have no accessible role, so they are read through
    // the input's own `list` association rather than a DOM query.
    const options = Array.from(topic.list?.options ?? []).map((option) => option.value);
    expect(options).toEqual(['Annual Hazmat Refresher', 'Hose Advancement']);
  });

  it('records the drill for the recorder and everyone checked', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    await user.type(await screen.findByLabelText(/Topic/), 'Hose Advancement');
    const minutes = screen.getByLabelText(/^Length \(minutes\)/);
    await user.clear(minutes);
    await user.type(minutes, '45');
    await user.click(screen.getByRole('checkbox', { name: 'Ana Crew' }));
    await user.click(screen.getByRole('checkbox', { name: 'Ben Crew' }));
    await user.click(screen.getByRole('button', { name: 'Send for review' }));

    await waitFor(() => expect(recordCrewTraining).toHaveBeenCalledTimes(1));
    const payload = recordCrewTraining.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      course_name: 'Hose Advancement',
      training_type: 'skills_practice',
      hours_completed: 0.75,
    });
    expect(payload.member_ids).toEqual(['me', 'ana', 'ben']);
    // Blank optional fields are omitted, never sent as empty strings.
    expect(payload).not.toHaveProperty('instructor', '');
    expect(payload.instructor).toBeUndefined();
    expect(await screen.findByText('Sent for review')).toBeInTheDocument();
  });

  it('checks everyone on a shift when the officer picks it', async () => {
    getCrewShiftOptions.mockResolvedValue([
      {
        id: 'shift-1',
        start_time: '2026-10-11T11:00:00Z',
        end_time: '2026-10-11T23:00:00Z',
        platoon: 'A',
        shift_officer_name: 'Lee Crew',
        member_ids: ['ana', 'cal'],
      },
    ]);
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    await user.selectOptions(await screen.findByLabelText('Shift (optional)'), 'shift-1');

    expect(screen.getByRole('checkbox', { name: 'Ana Crew' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Cal Crew' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Ben Crew' })).not.toBeChecked();
    expect(screen.getByText('3 members selected')).toBeInTheDocument();
  });

  describe('when the officer changes the shift', () => {
    const SHIFTS = [
      {
        id: 'shift-1',
        start_time: '2026-10-11T11:00:00Z',
        end_time: '2026-10-11T23:00:00Z',
        platoon: 'A',
        shift_officer_name: 'Lee Crew',
        member_ids: ['ana', 'cal'],
      },
      {
        id: 'shift-2',
        start_time: '2026-10-11T23:00:00Z',
        end_time: '2026-10-12T11:00:00Z',
        platoon: 'B',
        shift_officer_name: 'Lee Crew',
        member_ids: ['ben'],
      },
    ];

    beforeEach(() => {
      getCrewShiftOptions.mockReset();
      getCrewShiftOptions.mockResolvedValue(SHIFTS);
    });

    // Every checked member is credited, so a crew left checked by a shift the
    // officer moved away from would be filed as attending a drill they missed.
    it('unchecks the previous shift crew when another shift is picked', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RecordCrewTrainingPage />);
      const select = await screen.findByLabelText('Shift (optional)');

      await user.selectOptions(select, 'shift-1');
      await user.selectOptions(select, 'shift-2');

      expect(screen.getByRole('checkbox', { name: 'Ben Crew' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Ana Crew' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cal Crew' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Lee Crew (you)' })).toBeChecked();
    });

    it('unchecks the shift crew when the drill is untied from a shift', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RecordCrewTrainingPage />);
      const select = await screen.findByLabelText('Shift (optional)');

      await user.selectOptions(select, 'shift-1');
      await user.selectOptions(select, '');

      expect(screen.getByRole('checkbox', { name: 'Ana Crew' })).not.toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cal Crew' })).not.toBeChecked();
      expect(screen.getByText('1 member selected')).toBeInTheDocument();
    });

    it('keeps a member the officer checked by hand', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RecordCrewTrainingPage />);
      const select = await screen.findByLabelText('Shift (optional)');

      await user.click(screen.getByRole('checkbox', { name: 'Ana Crew' }));
      await user.selectOptions(select, 'shift-1');
      await user.selectOptions(select, 'shift-2');

      expect(screen.getByRole('checkbox', { name: 'Ana Crew' })).toBeChecked();
      expect(screen.getByRole('checkbox', { name: 'Cal Crew' })).not.toBeChecked();
    });

    it('unchecks the shift crew when the date changes', async () => {
      const user = userEvent.setup();
      renderWithRouter(<RecordCrewTrainingPage />);

      await user.selectOptions(await screen.findByLabelText('Shift (optional)'), 'shift-1');
      const date = screen.getByLabelText(/^Date/);
      await user.clear(date);
      await user.type(date, '2026-10-10');

      await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Ana Crew' })).not.toBeChecked());
      expect(screen.getByRole('checkbox', { name: 'Cal Crew' })).not.toBeChecked();
    });
  });

  it('refuses to send with nobody present', async () => {
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    await user.type(await screen.findByLabelText(/Topic/), 'Ladder Throws');
    await user.click(screen.getByRole('checkbox', { name: 'Lee Crew (you)' }));
    await user.click(screen.getByRole('button', { name: 'Send for review' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Select at least one member who was present.');
    expect(recordCrewTraining).not.toHaveBeenCalled();
  });

  it('shows the server refusal', async () => {
    recordCrewTraining.mockRejectedValue({
      isAxiosError: true,
      response: { status: 400, data: { detail: 'Hours exceed maximum of 2 per submission' } },
    });
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    await user.type(await screen.findByLabelText(/Topic/), 'Ladder Throws');
    await user.click(screen.getByRole('button', { name: 'Send for review' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Hours exceed maximum of 2 per submission');
  });

  it('refuses to send without a date, in plain words', async () => {
    // A cleared date reached the API as completion_date "" and came back as a
    // Pydantic 422 the officer could not act on.
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    await user.type(await screen.findByLabelText(/Topic/), 'Ladder Throws');
    const date = screen.getByLabelText(/^Date/);
    expect(date).toBeRequired();
    await user.clear(date);
    await user.click(screen.getByRole('button', { name: 'Send for review' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter the date the training took place.');
    expect(recordCrewTraining).not.toHaveBeenCalled();
  });

  it('says the form could not be loaded, not that the reader is no shift officer', async () => {
    getCrewRecordingContext.mockRejectedValueOnce(new Error('Server error'));
    const user = userEvent.setup();
    renderWithRouter(<RecordCrewTrainingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByText('Shift officers only')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Send for review' })).toBeInTheDocument();
  });

  it('does not open a half-loaded form when its settings fail', async () => {
    getConfig.mockRejectedValueOnce(new Error('Server error'));
    renderWithRouter(<RecordCrewTrainingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
  });

  it('offers the shifts of the date shown, whatever order the answers arrive in', async () => {
    renderWithRouter(<RecordCrewTrainingPage />);
    const date = await screen.findByLabelText(/^Date/);
    let answerFirst: (options: unknown[]) => void = () => undefined;
    const shift = (id: string, platoon: string) => ({
      id,
      platoon,
      start_time: '2026-03-01T12:00:00Z',
      member_ids: [],
    });
    getCrewShiftOptions.mockImplementation((day: string) =>
      day === '2026-03-01'
        ? new Promise((resolve) => {
            answerFirst = resolve;
          })
        : Promise.resolve([shift('s2', 'B')])
    );

    fireEvent.change(date, { target: { value: '2026-03-01' } });
    fireEvent.change(date, { target: { value: '2026-03-02' } });
    expect(await screen.findByRole('option', { name: /Platoon B/ })).toBeInTheDocument();

    answerFirst([shift('s1', 'A')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole('option', { name: /Platoon A/ })).not.toBeInTheDocument();
  });
});
