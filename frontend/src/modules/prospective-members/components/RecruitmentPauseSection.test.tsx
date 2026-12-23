/**
 * Pausing and re-opening recruitment from Pipeline Settings.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../../test/utils';
import type { RecruitmentStatus } from '../types';

const mockGetStatus = vi.fn();
const mockPause = vi.fn();
const mockReopen = vi.fn();
const mockToastSuccess = vi.fn();
const mockToastError = vi.fn();

vi.mock('../services/api', () => ({
  recruitmentService: {
    getStatus: (...a: unknown[]) => mockGetStatus(...a) as unknown,
    pause: (...a: unknown[]) => mockPause(...a) as unknown,
    reopen: (...a: unknown[]) => mockReopen(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({
  default: {
    success: (...a: unknown[]) => mockToastSuccess(...a) as unknown,
    error: (...a: unknown[]) => mockToastError(...a) as unknown,
  },
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));

import { RecruitmentPauseSection } from './RecruitmentPauseSection';

const open: RecruitmentStatus = {
  pipeline_id: 'pipe-1',
  paused: false,
  mode: 'hold',
  freeze_applicants: false,
  message: null,
  effective_message: 'We will keep your application on file.',
  paused_at: null,
  reopens_at: null,
  retention_days: null,
  held_new_count: 0,
  held_in_progress_count: 0,
  active_count: 4,
};

const paused: RecruitmentStatus = {
  ...open,
  paused: true,
  freeze_applicants: true,
  message: 'Back in the spring.',
  effective_message: 'Back in the spring.',
  paused_at: '2026-01-05T15:00:00Z',
  reopens_at: '2099-03-01T14:00:00Z',
  held_new_count: 2,
  held_in_progress_count: 3,
};

const renderSection = () => renderWithRouter(<RecruitmentPauseSection pipelineId="pipe-1" />);

describe('RecruitmentPauseSection', () => {
  beforeEach(() => {
    for (const mock of [mockGetStatus, mockPause, mockReopen, mockToastSuccess, mockToastError]) mock.mockReset();
  });

  describe('while recruitment is open', () => {
    beforeEach(() => {
      mockGetStatus.mockResolvedValue(open);
      mockPause.mockResolvedValue({ ...open, paused: true });
    });

    it('pauses with the choices made, after naming what the pause will do', async () => {
      const user = userEvent.setup();
      renderSection();

      await user.click(await screen.findByRole('radio', { name: /Close the application form/ }));
      await user.click(screen.getByRole('checkbox', { name: /Also put applicants already in the pipeline on hold/ }));
      await user.type(screen.getByRole('textbox', { name: /Message on the application form/ }), '  Back soon  ');
      await user.click(screen.getByRole('button', { name: 'Pause Recruitment' }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('The application form will stop taking applications.');
      expect(dialog).toHaveTextContent('4 applicants already in the pipeline will be put on hold');
      expect(mockPause).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Pause recruitment' }));

      await waitFor(() =>
        expect(mockPause).toHaveBeenCalledWith('pipe-1', {
          mode: 'closed',
          freeze_applicants: true,
          message: 'Back soon',
          reopens_at: null,
          retention_days: null,
          expect_paused: false,
        })
      );
      expect(mockToastSuccess).toHaveBeenCalledWith('Recruitment paused');
    });

    it('sends a blank message as null and the re-opening date as UTC', async () => {
      const user = userEvent.setup();
      renderSection();

      const date = await screen.findByLabelText(/Re-open automatically on/);
      await user.type(date, '2027-03-01T09:30');
      await user.click(screen.getByRole('button', { name: 'Pause Recruitment' }));
      await user.click(await screen.findByRole('button', { name: 'Pause recruitment' }));

      await waitFor(() =>
        expect(mockPause).toHaveBeenCalledWith('pipe-1', {
          mode: 'hold',
          freeze_applicants: false,
          message: null,
          reopens_at: '2027-03-01T09:30:00.000Z',
          retention_days: null,
          expect_paused: false,
        })
      );
    });

    it('sends the retention limit and says what it will do', async () => {
      const user = userEvent.setup();
      renderSection();

      await user.type(await screen.findByLabelText(/Keep applications on file for/), '90');
      await user.click(screen.getByRole('button', { name: 'Pause Recruitment' }));

      expect(await screen.findByRole('dialog')).toHaveTextContent(
        'An application kept on file for 90 days becomes inactive, after the coordinators are warned a week ahead.'
      );
      await user.click(screen.getByRole('button', { name: 'Pause recruitment' }));

      await waitFor(() =>
        expect(mockPause).toHaveBeenCalledWith('pipe-1', {
          mode: 'hold',
          freeze_applicants: false,
          message: null,
          reopens_at: null,
          retention_days: 90,
          expect_paused: false,
        })
      );
    });

    it('refuses a limit outside the range before asking the server', async () => {
      const user = userEvent.setup();
      renderSection();

      await user.type(await screen.findByLabelText(/Keep applications on file for/), '7');
      await user.click(screen.getByRole('button', { name: 'Pause Recruitment' }));

      expect(
        await screen.findByText('Enter a whole number of days from 30 to 730, or leave it blank.')
      ).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(mockPause).not.toHaveBeenCalled();
    });

    it('does nothing when the officer keeps recruitment open', async () => {
      const user = userEvent.setup();
      renderSection();

      await user.click(await screen.findByRole('button', { name: 'Pause Recruitment' }));
      await user.click(await screen.findByRole('button', { name: 'Keep it open' }));

      expect(mockPause).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Re-open Recruitment' })).not.toBeInTheDocument();
    });

    it('quotes the built-in notice the form shows when no message is written', async () => {
      renderSection();

      expect(
        await screen.findByText('Left blank, the form says: "We will keep your application on file."')
      ).toBeInTheDocument();
    });
  });

  describe('while recruitment is paused', () => {
    beforeEach(() => {
      mockGetStatus.mockResolvedValue(paused);
      mockPause.mockResolvedValue(paused);
      mockReopen.mockResolvedValue(open);
    });

    it('reports the pause, its date and who it is holding', async () => {
      renderSection();

      await screen.findByText(/Recruitment is paused since/);
      const summary = screen.getByRole('status');
      expect(summary).toHaveTextContent('It re-opens automatically on');
      expect(summary).toHaveTextContent('2 applications kept on file, 3 applicants in the pipeline on hold.');
      expect(screen.getByRole('textbox', { name: /Message on the application form/ })).toHaveValue(
        'Back in the spring.'
      );
      expect(screen.getByLabelText(/Re-open automatically on/)).toHaveValue('2099-03-01T14:00');
    });

    it('says a re-opening date that has passed is due, not upcoming', async () => {
      // The hourly task re-opens it; until then the date is in the past.
      mockGetStatus.mockResolvedValue({ ...paused, reopens_at: '2026-03-01T14:00:00Z' });
      renderSection();

      await screen.findByText(/Recruitment is paused since/);
      const summary = screen.getByRole('status');
      expect(summary).toHaveTextContent('It was due to re-open on');
      expect(summary).toHaveTextContent('and re-opens at the next hourly check.');
      expect(summary).not.toHaveTextContent('It re-opens automatically on');
    });

    it('does not offer to change the freeze, which was set when the pause began', async () => {
      renderSection();

      const freeze = await screen.findByRole('checkbox', {
        name: /Also put applicants already in the pipeline on hold/,
      });
      expect(freeze).toBeChecked();
      expect(freeze).toBeDisabled();
    });

    it('saves changed settings without asking again', async () => {
      const user = userEvent.setup();
      renderSection();

      const message = await screen.findByRole('textbox', { name: /Message on the application form/ });
      await user.clear(message);
      await user.click(screen.getByRole('button', { name: 'Save Pause Settings' }));

      await waitFor(() =>
        expect(mockPause).toHaveBeenCalledWith('pipe-1', {
          mode: 'hold',
          freeze_applicants: true,
          message: null,
          reopens_at: '2099-03-01T14:00:00.000Z',
          retention_days: null,
          expect_paused: true,
        })
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('shows the limit in force and clears it when the field is emptied', async () => {
      mockGetStatus.mockResolvedValue({ ...paused, retention_days: 120 });
      const user = userEvent.setup();
      renderSection();

      const limit = await screen.findByLabelText(/Keep applications on file for/);
      expect(limit).toHaveValue(120);
      await user.clear(limit);
      await user.click(screen.getByRole('button', { name: 'Save Pause Settings' }));

      await waitFor(() =>
        expect(mockPause).toHaveBeenCalledWith('pipe-1', expect.objectContaining({ retention_days: null }))
      );
    });

    it('re-opens after saying how many held applicants will be released and emailed', async () => {
      const user = userEvent.setup();
      renderSection();

      await user.click(await screen.findByRole('button', { name: 'Re-open Recruitment' }));
      expect(await screen.findByRole('dialog')).toHaveTextContent('5 held applicants will be released and emailed');
      expect(mockReopen).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Re-open recruitment' }));

      await waitFor(() => expect(mockReopen).toHaveBeenCalledWith('pipe-1'));
      expect(await screen.findByRole('button', { name: 'Pause Recruitment' })).toBeInTheDocument();
    });

    it('stays paused and says why when the server refuses', async () => {
      mockReopen.mockRejectedValue(new Error('Recruitment is not paused'));
      const user = userEvent.setup();
      renderSection();

      await user.click(await screen.findByRole('button', { name: 'Re-open Recruitment' }));
      await user.click(await screen.findByRole('button', { name: 'Re-open recruitment' }));

      await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Recruitment is not paused'));
      expect(screen.getByRole('button', { name: 'Re-open Recruitment' })).toBeInTheDocument();
    });
  });

  it('shows the pipeline as it is now when another officer changed it first', async () => {
    mockGetStatus.mockResolvedValueOnce(paused).mockResolvedValue(open);
    mockPause.mockRejectedValue({
      response: { status: 409, data: { detail: 'Someone else re-opened recruitment.' } },
    });
    const user = userEvent.setup();
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Save Pause Settings' }));

    expect(await screen.findByRole('button', { name: 'Pause Recruitment' })).toBeEnabled();
    expect(mockToastError).toHaveBeenCalledWith('Someone else re-opened recruitment.');
    expect(mockToastSuccess).not.toHaveBeenCalled();
  });

  it('does not show a pause answer for a pipeline the officer has since left', async () => {
    const user = userEvent.setup();
    let resolvePause: (value: RecruitmentStatus) => void = () => undefined;
    mockGetStatus.mockImplementation((id: string) =>
      Promise.resolve(id === 'pipe-1' ? open : { ...open, pipeline_id: 'pipe-2', active_count: 9 })
    );
    mockPause.mockImplementation(
      () =>
        new Promise<RecruitmentStatus>((resolve) => {
          resolvePause = resolve;
        })
    );
    const { rerender } = renderSection();

    await user.click(await screen.findByRole('button', { name: 'Pause Recruitment' }));
    await user.click(await screen.findByRole('button', { name: 'Pause recruitment' }));
    await waitFor(() => expect(mockPause).toHaveBeenCalledTimes(1));

    rerender(<RecruitmentPauseSection pipelineId="pipe-2" />);
    await waitFor(() => expect(mockGetStatus).toHaveBeenCalledWith('pipe-2'));
    expect(await screen.findByRole('button', { name: 'Pause Recruitment' })).toBeEnabled();

    resolvePause({ ...paused, pipeline_id: 'pipe-1' });
    await waitFor(() => expect(mockToastSuccess).not.toHaveBeenCalled());
    expect(screen.queryByText('Recruitment is paused')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause Recruitment' })).toBeEnabled();
  });

  it('says so when the status cannot be loaded', async () => {
    mockGetStatus.mockRejectedValue(new Error('Network down'));
    renderSection();

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
    expect(screen.queryByRole('button', { name: 'Pause Recruitment' })).not.toBeInTheDocument();
  });
});
