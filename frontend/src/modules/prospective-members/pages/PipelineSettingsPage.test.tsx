import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { DEFAULT_INACTIVITY_CONFIG, type Pipeline, type PipelineStats } from '../types';

const mockUpdatePipeline = vi.fn();
const mockSetCurrentPipeline = vi.fn();
let mockCurrentPipeline: Pipeline;
let mockStoreError: string | null = null;
let mockStats: PipelineStats | null = null;
const mockGetTemplates = vi.fn();
const mockFetchPipelines = vi.fn();

vi.mock('../services/api', () => ({
  pipelineService: {
    updatePipeline: (...args: unknown[]) => mockUpdatePipeline(...args) as unknown,
    getTemplates: (...args: unknown[]) => mockGetTemplates(...args) as unknown,
  },
}));

vi.mock('../store/prospectiveMembersStore', () => ({
  useProspectiveMembersStore: () => ({
    pipelines: [],
    error: mockStoreError,
    currentPipeline: mockCurrentPipeline,
    pipelineStats: mockStats,
    isLoadingPipelines: false,
    isLoadingPipeline: false,
    isLoadingStats: false,
    fetchPipelines: mockFetchPipelines,
    fetchPipeline: vi.fn(),
    fetchPipelineStats: vi.fn(),
    setCurrentPipeline: mockSetCurrentPipeline,
    duplicatePipeline: vi.fn(),
    setDefaultPipeline: vi.fn(),
    saveAsTemplate: vi.fn(),
  }),
}));

vi.mock('../components/PipelineBuilder', () => ({ PipelineBuilder: () => null }));
vi.mock('../components/ReportStageGroupsEditor', () => ({ ReportStageGroupsEditor: () => null }));
// Covered by its own test; it loads its status through a service this file does not mock.
vi.mock('../components/RecruitmentPauseSection', () => ({ RecruitmentPauseSection: () => null }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { PipelineSettingsPage } from './PipelineSettingsPage';

const pipeline = (overrides: Partial<Pipeline> = {}): Pipeline => ({
  id: 'pipe-1',
  organization_id: 'org-1',
  name: 'Recruit',
  is_active: true,
  is_template: false,
  is_default: true,
  inactivity_config: DEFAULT_INACTIVITY_CONFIG,
  conversion_config: {
    operational: { member_class: 'operational', member_status: 'probationary' },
    administrative: { member_class: 'administrative', member_status: 'regular' },
  },
  public_status_enabled: true,
  public_show_future_stages: true,
  auto_transfer_on_approval: false,
  stages: [],
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
});

const renderPage = () =>
  render(
    <MemoryRouter>
      <PipelineSettingsPage />
    </MemoryRouter>
  );

describe('PipelineSettingsPage show upcoming stages', () => {
  beforeEach(() => {
    mockUpdatePipeline.mockReset();
    mockSetCurrentPipeline.mockReset();
    mockCurrentPipeline = pipeline();
  });

  it('turns off upcoming stages for the pipeline', async () => {
    mockUpdatePipeline.mockResolvedValue(pipeline({ public_show_future_stages: false }));
    renderPage();

    const toggle = screen.getByRole('checkbox', { name: /Show upcoming stages/i });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);

    expect(mockUpdatePipeline).toHaveBeenCalledWith('pipe-1', { public_show_future_stages: false });
    expect(mockSetCurrentPipeline).toHaveBeenCalledWith(expect.objectContaining({ public_show_future_stages: false }));
  });

  it('is disabled while the public status page is off', () => {
    mockCurrentPipeline = pipeline({ public_status_enabled: false });
    renderPage();

    expect(screen.getByRole('checkbox', { name: /Show upcoming stages/i })).toBeDisabled();
  });

  // An Enable Status Page stage opens the page for applicants who reach it
  // even with the switch off, and this setting still shapes what they see.
  const statusStage = (enable: boolean) => ({
    id: 'stage-1',
    pipeline_id: 'pipe-1',
    name: 'Reveal status page',
    stage_type: 'status_page_toggle' as const,
    config: { enable_public_status: enable },
    sort_order: 0,
    is_required: true,
    notify_prospect_on_completion: false,
    public_visible: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  it('stays available when a stage enables the page with the switch off', () => {
    mockCurrentPipeline = pipeline({ public_status_enabled: false, stages: [statusStage(true)] });
    renderPage();

    expect(screen.getByRole('checkbox', { name: /Show upcoming stages/i })).toBeEnabled();
  });

  it('stays disabled when the only such stage disables the page', () => {
    mockCurrentPipeline = pipeline({ public_status_enabled: false, stages: [statusStage(false)] });
    renderPage();

    expect(screen.getByRole('checkbox', { name: /Show upcoming stages/i })).toBeDisabled();
  });
});

describe('PipelineSettingsPage automatic transfer', () => {
  beforeEach(() => {
    mockUpdatePipeline.mockReset();
    mockSetCurrentPipeline.mockReset();
    mockCurrentPipeline = pipeline();
  });

  it('shows which way the pipeline is set', () => {
    mockCurrentPipeline = pipeline({ auto_transfer_on_approval: true });
    renderPage();

    expect(screen.getByRole('checkbox', { name: /members automatically/i })).toBeChecked();
  });

  it('turns automatic transfer on for the pipeline', async () => {
    mockUpdatePipeline.mockResolvedValue(pipeline({ auto_transfer_on_approval: true }));
    renderPage();

    const toggle = screen.getByRole('checkbox', { name: /members automatically/i });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);

    expect(mockUpdatePipeline).toHaveBeenCalledWith('pipe-1', { auto_transfer_on_approval: true });
    expect(mockSetCurrentPipeline).toHaveBeenCalledWith(expect.objectContaining({ auto_transfer_on_approval: true }));
  });

  it('says what the switch does, not only its name', () => {
    renderPage();

    expect(screen.getByText(/Skipping the final stage never converts anyone/)).toBeInTheDocument();
  });
});

// The dialog said deleting a pipeline permanently deleted its applicants'
// application records. The applicants survive, unlinked from any pipeline;
// what goes is their stage-by-stage progress.
describe('PipelineSettingsPage delete dialog', () => {
  beforeEach(() => {
    mockUpdatePipeline.mockReset();
    mockSetCurrentPipeline.mockReset();
    mockCurrentPipeline = pipeline({ applicant_count: 3 });
  });

  it('states what is actually deleted and what is kept', async () => {
    renderPage();

    await userEvent.click(screen.getByRole('button', { name: 'Delete pipeline' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('This pipeline has 3 applicants.');
    expect(dialog).toHaveTextContent('deletes its stages and every applicant’s stage-by-stage progress');
    expect(dialog).toHaveTextContent(
      'The applicant records themselves are kept, but no longer belong to any pipeline.'
    );
    expect(dialog).not.toHaveTextContent('application records');
  });
});

describe('PipelineSettingsPage keeping what the officer is editing', () => {
  beforeEach(() => {
    mockUpdatePipeline.mockReset();
    mockSetCurrentPipeline.mockReset();
    mockFetchPipelines.mockReset();
    mockStoreError = null;
    mockCurrentPipeline = pipeline();
  });

  it('keeps an unsaved inactivity change when another setting on the same pipeline is saved', async () => {
    const user = userEvent.setup();
    const view = renderPage();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Custom Timeout (days)')).toBeInTheDocument();

    // A toggle saves and hands the page the pipeline the server returned.
    mockCurrentPipeline = pipeline({ public_show_future_stages: false });
    view.rerender(
      <MemoryRouter>
        <PipelineSettingsPage />
      </MemoryRouter>
    );

    expect(screen.getByLabelText('Custom Timeout (days)')).toBeInTheDocument();
  });

  it('loads the settings of a different pipeline when one is picked', () => {
    const view = renderPage();
    mockCurrentPipeline = pipeline({
      id: 'pipe-2',
      inactivity_config: { ...DEFAULT_INACTIVITY_CONFIG, timeout_preset: 'custom', custom_timeout_days: 30 },
    });
    view.rerender(
      <MemoryRouter>
        <PipelineSettingsPage />
      </MemoryRouter>
    );

    expect(screen.getByLabelText('Custom Timeout (days)')).toHaveValue(30);
  });
});

describe('PipelineSettingsPage when the pipelines cannot be loaded', () => {
  beforeEach(() => {
    mockFetchPipelines.mockReset();
    mockStoreError = 'Failed to load pipelines';
    mockCurrentPipeline = null as unknown as Pipeline;
  });

  it('says the list failed to load, with a retry, instead of "No pipelines yet"', async () => {
    const user = userEvent.setup();
    renderPage();

    expect(screen.queryByText('No pipelines yet')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to load pipelines');
    mockFetchPipelines.mockClear();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mockFetchPipelines).toHaveBeenCalledTimes(1);
  });
});

describe('PipelineSettingsPage says and saves what is on screen', () => {
  beforeEach(() => {
    mockUpdatePipeline.mockReset();
    mockUpdatePipeline.mockResolvedValue(pipeline());
    mockSetCurrentPipeline.mockReset();
    mockGetTemplates.mockReset();
    mockCurrentPipeline = pipeline();
    mockStats = null;
    mockStoreError = null;
  });

  it('does not rename the open pipeline to a name typed into Create Pipeline', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Create pipeline' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Pipeline Name/), 'Junior members');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await user.click(screen.getByRole('button', { name: 'Edit pipeline name' }));
    expect(screen.getByLabelText('Pipeline name')).toHaveValue('Recruit');
  });

  it('stores the 90 days a custom timeout shows when nobody has typed in it', async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Custom' }));
    expect(screen.getByLabelText('Custom Timeout (days)')).toHaveValue(90);
    await user.click(screen.getByRole('button', { name: 'Save Inactivity Settings' }));

    expect(mockUpdatePipeline).toHaveBeenCalledWith(
      'pipe-1',
      expect.objectContaining({
        inactivity_config: expect.objectContaining({ timeout_preset: 'custom', custom_timeout_days: 90 }) as unknown,
      })
    );
  });

  it('warns about applicants still in process, not everyone the pipeline ever had', () => {
    mockCurrentPipeline = pipeline({ applicant_count: 40, open_applicant_count: 2 });
    renderPage();
    expect(screen.getByText(/Active pipeline with 2 applicants in process/)).toBeInTheDocument();
  });

  it('shows who is on hold before anybody has converted, and no rate for no decisions', () => {
    mockStats = {
      pipeline_id: 'pipe-1',
      total_applicants: 3,
      active_applicants: 1,
      converted_count: 0,
      rejected_count: 0,
      withdrawn_count: 0,
      on_hold_count: 2,
      inactive_count: 0,
      warning_count: 0,
      avg_days_to_convert: null,
      by_stage: [],
      conversion_rate: null,
    };
    renderPage();
    expect(screen.getByText('2 on hold')).toBeInTheDocument();
    expect(screen.queryByText('0%')).not.toBeInTheDocument();
  });

  it('says the templates could not be loaded rather than that there are none', async () => {
    mockGetTemplates.mockRejectedValue(new Error('Server unavailable'));
    const user = userEvent.setup();
    renderPage();
    await user.click(screen.getByRole('button', { name: 'Browse templates' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');
    expect(screen.queryByText('No templates available')).not.toBeInTheDocument();
  });
});
