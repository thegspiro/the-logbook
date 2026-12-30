import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../../test/utils';
import MemberVisibilityPage from './MemberVisibilityPage';
import MemberVisibilitySettingsPanel from './MemberVisibilitySettingsPanel';

const mockGetConfig = vi.fn();
const mockUpdateConfig = vi.fn();
const mockToastError = vi.fn();
const mockToastSuccess = vi.fn();

vi.mock('../../services/api', () => ({
  trainingModuleConfigService: {
    getConfig: (...args: unknown[]) => mockGetConfig(...args) as unknown,
    updateConfig: (...args: unknown[]) => mockUpdateConfig(...args) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: {
    success: (...args: unknown[]) => mockToastSuccess(...args) as unknown,
    error: (...args: unknown[]) => mockToastError(...args) as unknown,
  },
}));

const auth = vi.hoisted(() => ({ permissions: [] as string[] }));

vi.mock('../../stores/authStore', () => ({
  useAuthStore: (selector: (s: { checkPermission: (p: string) => boolean }) => unknown) =>
    selector({ checkPermission: (p: string) => auth.permissions.includes(p) }),
}));

describe('Member Visibility settings', () => {
  beforeEach(() => {
    auth.permissions = [];
    [mockGetConfig, mockUpdateConfig, mockToastError, mockToastSuccess].forEach((mock) => mock.mockReset());
    mockGetConfig.mockResolvedValue({});
  });

  it('offers a training.configure holder only the disclosure settings', async () => {
    auth.permissions = ['training.configure'];
    mockGetConfig.mockResolvedValue({ report_review_required: false, rating_scale_type: 'stars' });
    renderWithRouter(<MemberVisibilitySettingsPanel />);

    // The backend refuses these fields without training.manage, so showing
    // them would be offering a control that can only 403.
    expect(await screen.findByText(/Control what training data members can see/)).toBeInTheDocument();
    expect(screen.queryByText('Shift Report Configuration')).not.toBeInTheDocument();
    expect(screen.queryByText('Report Review Workflow')).not.toBeInTheDocument();
    expect(screen.queryByText('Rating Scale')).not.toBeInTheDocument();
  });

  it('offers the shift-report half to a training.manage holder', async () => {
    auth.permissions = ['training.manage'];
    mockGetConfig.mockResolvedValue({ report_review_required: false, rating_scale_type: 'stars' });
    renderWithRouter(<MemberVisibilitySettingsPanel />);

    expect(await screen.findByText('Shift Report Configuration')).toBeInTheDocument();
    expect(screen.getByText('Report Review Workflow')).toBeInTheDocument();
  });

  // Each control's visible title is a paragraph above it, not a <label>, so
  // a screen reader announced a bare "combobox" with nothing to say what it
  // set.
  it('names every settings control after the title shown above it', async () => {
    auth.permissions = ['training.manage'];
    mockGetConfig.mockResolvedValue({
      report_review_required: true,
      rating_scale_type: 'competency',
      skills_result_disclosure: 'full',
    });
    renderWithRouter(<MemberVisibilitySettingsPanel />);

    expect(await screen.findByRole('combobox', { name: 'What the member sees' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'When they see it' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Review Role' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Rating Label' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Scale Type' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Scale label for level 1' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Scale label for level 5' })).toBeInTheDocument();
  });

  it('offers no save bar until a setting changes, then counts the changes', async () => {
    auth.permissions = ['training.configure'];
    mockGetConfig.mockResolvedValue({
      show_training_history: true,
      show_officer_narrative: false,
      report_review_required: false,
      rating_scale_type: 'stars',
    });
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    const history = await screen.findByRole('checkbox', { name: /training history/i });
    expect(screen.queryByRole('button', { name: /^save/i })).not.toBeInTheDocument();

    await user.click(history);
    expect(screen.getByRole('status')).toHaveTextContent('1 unsaved change');
    expect(screen.getByRole('button', { name: 'Save 1 Change' })).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: /officer narrative/i }));
    expect(screen.getByRole('status')).toHaveTextContent('2 unsaved changes');
    expect(screen.getByRole('button', { name: 'Save 2 Changes' })).toBeInTheDocument();
  });

  // The count used to be of fields touched, not fields changed: putting a
  // setting back to its saved value still offered "Save 2 Changes", and
  // saving wrote values identical to the stored ones.
  it('drops a change once the setting is put back to its saved value', async () => {
    auth.permissions = ['training.configure'];
    mockGetConfig.mockResolvedValue({
      show_training_history: true,
      skills_result_disclosure: 'full',
      skills_result_release: 'on_completion',
      report_review_required: false,
      rating_scale_type: 'stars',
    });
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    const history = await screen.findByRole('checkbox', { name: /training history/i });
    const what = screen.getByRole('combobox', { name: 'What the member sees' });

    await user.click(history);
    await user.selectOptions(what, 'scores');
    expect(screen.getByRole('button', { name: 'Save 2 Changes' })).toBeInTheDocument();

    await user.click(history);
    expect(screen.getByRole('button', { name: 'Save 1 Change' })).toBeInTheDocument();

    await user.selectOptions(what, 'full');
    expect(screen.queryByRole('button', { name: /^save/i })).not.toBeInTheDocument();
  });

  it('says so when the settings cannot be saved', async () => {
    // A refused save used to return the button to "Save 1 Change" with
    // nothing said.
    auth.permissions = ['training.configure'];
    mockGetConfig.mockResolvedValue({
      show_training_history: true,
      report_review_required: false,
      rating_scale_type: 'stars',
    });
    mockUpdateConfig.mockReset();
    mockUpdateConfig.mockRejectedValue(new Error('Not allowed'));
    mockToastError.mockReset();
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    await user.click(await screen.findByRole('checkbox', { name: /training history/i }));
    await user.click(screen.getByRole('button', { name: 'Save 1 Change' }));

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith('Not allowed'));
    expect(screen.getByRole('button', { name: 'Save 1 Change' })).toBeInTheDocument();
  });

  it('lets the rating label be emptied and typed again', async () => {
    auth.permissions = ['training.manage'];
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    const label = await screen.findByLabelText('Rating Label');

    await user.clear(label);
    expect(label).toHaveValue('');
    await user.type(label, 'Skills');
    expect(label).toHaveValue('Skills');
  });

  it('says so when the settings cannot be loaded, and loads them on Try again', async () => {
    auth.permissions = ['training.configure'];
    mockGetConfig.mockRejectedValue(new Error('config unavailable'));
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('config unavailable');

    mockGetConfig.mockResolvedValue({ show_training_history: true });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('checkbox', { name: /training history/i })).toBeChecked();
  });

  it('sends only what changed, and says it saved', async () => {
    auth.permissions = ['training.configure'];
    mockGetConfig.mockResolvedValue({ show_training_history: true });
    mockUpdateConfig.mockResolvedValue({ show_training_history: false });
    const user = userEvent.setup();
    renderWithRouter(<MemberVisibilitySettingsPanel />);
    await user.click(await screen.findByRole('checkbox', { name: /training history/i }));
    await user.click(screen.getByRole('button', { name: 'Save 1 Change' }));

    expect(mockUpdateConfig).toHaveBeenCalledWith({ show_training_history: false });
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith('Settings saved'));
    expect(screen.queryByRole('button', { name: /^save/i })).not.toBeInTheDocument();
  });

  describe('on its own page', () => {
    it('is shown to someone who cannot open Training Administration', async () => {
      auth.permissions = ['training.configure'];
      renderWithRouter(<MemberVisibilityPage />);
      expect(screen.getByRole('heading', { level: 1, name: 'Training Visibility' })).toBeInTheDocument();
      expect(await screen.findByRole('checkbox', { name: /training history/i })).toBeInTheDocument();
    });

    it('sends a training manager to the hub', async () => {
      auth.permissions = ['training.manage'];
      window.history.pushState({}, '', '/training/member-visibility');
      renderWithRouter(<MemberVisibilityPage />);
      await waitFor(() => expect(window.location.search).toBe('?page=settings&tab=member-visibility'));
      expect(window.location.pathname).toBe('/training/admin');
    });
  });
});
