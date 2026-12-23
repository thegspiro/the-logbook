import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormsListResponse } from '@/services/formTypes';

const mockGetForms = vi.fn();
const mockGetEvents = vi.fn();
const mockGetTemplates = vi.fn();
const mockGetRoles = vi.fn();

vi.mock('@/services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/api')>()),
  roleService: {
    getRoles: (...args: unknown[]) => mockGetRoles(...args) as unknown,
  },
  emailTemplatesService: {
    getTemplates: (...args: unknown[]) => mockGetTemplates(...args) as unknown,
  },
}));

vi.mock('@/services/formsServices', () => ({
  formsService: {
    getForms: (...args: unknown[]) => mockGetForms(...args) as unknown,
  },
}));

vi.mock('@/services/eventServices', () => ({
  eventService: {
    getEvents: (...args: unknown[]) => mockGetEvents(...args) as unknown,
    getVisibleEventTypesWithCategories: vi
      .fn()
      .mockResolvedValue({ visible_event_types: [], custom_event_categories: [] }),
  },
}));

vi.mock('@/utils/eventHelpers', () => ({
  getEventTypeLabel: (type: string) => {
    const labels: Record<string, string> = {
      business_meeting: 'Business Meeting',
      training: 'Training',
      public_education: 'Public Education',
    };
    return labels[type] ?? type;
  },
}));

vi.mock('@/utils/dateFormatting', () => ({
  formatDateTime: (d: string) => new Date(d).toISOString(),
}));

import { StageConfigModal } from './StageConfigModal';
import type { AutomatedEmailStageConfig, PipelineStage, PipelineStageCreate } from '../types';

/** The saved config, narrowed to the automated-email shape these tests assert on. */
const emailConfigOf = (saved: PipelineStageCreate | undefined): AutomatedEmailStageConfig | undefined => {
  const config = saved?.config;
  return config && 'email_subject' in config ? config : undefined;
};

const mockForms: FormsListResponse = {
  forms: [
    {
      id: 'form-1',
      organization_id: 'org-1',
      name: 'New Member Application',
      description: 'Application for new members',
      category: 'membership',
      status: 'published',
      allow_multiple_submissions: false,
      require_authentication: true,
      notify_on_submission: true,
      is_public: true,
      allow_embed: false,
      public_slug: 'new-member-app',
      version: 1,
      is_template: false,
      field_count: 10,
      submission_count: 5,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-15T00:00:00Z',
    },
    {
      id: 'form-2',
      organization_id: 'org-1',
      name: 'Background Check Authorization',
      category: '',
      status: 'published',
      allow_multiple_submissions: false,
      require_authentication: true,
      notify_on_submission: false,
      is_public: false,
      allow_embed: false,
      version: 1,
      is_template: false,
      field_count: 5,
      submission_count: 3,
      created_at: '2026-01-05T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
  ],
  total: 2,
  skip: 0,
  limit: 200,
};

const mockUpcomingEvents = [
  {
    id: 'evt-1',
    title: 'March Business Meeting',
    event_type: 'business_meeting',
    start_datetime: '2026-04-15T19:00:00Z',
    end_datetime: '2026-04-15T21:00:00Z',
    location_name: 'Station 1',
    requires_rsvp: false,
    is_mandatory: false,
    is_cancelled: false,
  },
  {
    id: 'evt-2',
    title: 'Spring Training Session',
    event_type: 'training',
    start_datetime: '2026-04-20T09:00:00Z',
    end_datetime: '2026-04-20T12:00:00Z',
    location_name: 'Training Center',
    requires_rsvp: true,
    is_mandatory: true,
    is_cancelled: false,
  },
];

const defaultProps = {
  isOpen: true,
  onClose: vi.fn(),
  onSave: vi.fn().mockResolvedValue(true),
};

describe('StageConfigModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockResolvedValue(mockUpcomingEvents);
    // jsdom does not implement scrollIntoView
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('renders the modal when open', () => {
    render(<StageConfigModal {...defaultProps} />);
    expect(screen.getByText('Add Pipeline Stage')).toBeInTheDocument();
  });

  it('does not render when closed', () => {
    render(<StageConfigModal {...defaultProps} isOpen={false} />);
    expect(screen.queryByText('Add Pipeline Stage')).not.toBeInTheDocument();
  });

  // =========================================================================
  // Form Dropdown Tests
  // =========================================================================

  it('fetches published forms when modal opens', async () => {
    render(<StageConfigModal {...defaultProps} />);
    await waitFor(() => {
      expect(mockGetForms).toHaveBeenCalledWith({ status: 'published', limit: 200 });
    });
  });

  it('shows form dropdown with published forms when form_submission type is selected', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    expect(screen.getByText('New Member Application (membership)')).toBeInTheDocument();
    expect(screen.getByText('Background Check Authorization')).toBeInTheDocument();
  });

  it('sets form_id and form_name when a form is selected from dropdown', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText(/stage name/i), 'Application Step');
    await user.selectOptions(screen.getByRole('combobox'), 'form-1');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'form_submission',
        config: expect.objectContaining({
          form_id: 'form-1',
          form_name: 'New Member Application',
        }) as unknown,
      })
    );
  });

  it('shows error state when forms fail to load', async () => {
    mockGetForms.mockRejectedValue(new Error('Network error'));
    render(<StageConfigModal {...defaultProps} />);

    await userEvent.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByText('Failed to load forms')).toBeInTheDocument();
    });
  });

  it('allows retrying after a form fetch failure', async () => {
    const user = userEvent.setup();
    mockGetForms.mockRejectedValueOnce(new Error('Network error'));
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByText('Failed to load forms')).toBeInTheDocument();
    });

    mockGetForms.mockResolvedValueOnce(mockForms);
    await user.click(screen.getByText('Retry'));

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
  });

  it('shows helpful message when no published forms exist', async () => {
    mockGetForms.mockResolvedValue({ forms: [], total: 0, skip: 0, limit: 200 });
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByText(/no published forms found/i)).toBeInTheDocument();
    });
  });

  it('validates that a form is selected before saving', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));
    await user.type(screen.getByLabelText(/stage name/i), 'Application Step');

    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText('Select a form')).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('shows category in parentheses for forms that have one', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    const options = screen.getAllByRole('option');
    expect(options[1]?.textContent).toBe('New Member Application (membership)');
    expect(options[2]?.textContent).toBe('Background Check Authorization');
  });

  // =========================================================================
  // Meeting Stage Type Tests
  // =========================================================================

  it('displays meeting stage type option', () => {
    render(<StageConfigModal {...defaultProps} />);
    expect(screen.getByText('Meeting')).toBeInTheDocument();
    expect(screen.getByText('Require attendance at or scheduling of a meeting.')).toBeInTheDocument();
  });

  it('shows meeting type dropdown when meeting type is selected', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));

    expect(screen.getByLabelText('Meeting Type')).toBeInTheDocument();
    expect(screen.getByText('Meeting with Chief')).toBeInTheDocument();
    expect(screen.getByText('Meeting with President')).toBeInTheDocument();
    expect(screen.getByText('Informational Meeting')).toBeInTheDocument();
    expect(screen.getByText('Business Meeting')).toBeInTheDocument();
    expect(screen.getByText('Other')).toBeInTheDocument();
  });

  it('saves meeting stage with correct config', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Meet the Chief');
    await user.selectOptions(screen.getByLabelText('Meeting Type'), 'chief_meeting');
    await user.type(screen.getByLabelText(/meeting details/i), 'Meet with Chief Smith');

    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Meet the Chief',
        stage_type: 'meeting',
        config: expect.objectContaining({
          meeting_type: 'chief_meeting',
          meeting_description: 'Meet with Chief Smith',
        }) as unknown,
      })
    );
  });

  it('allows changing meeting type', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));
    await user.selectOptions(screen.getByLabelText('Meeting Type'), 'business_meeting');

    expect(screen.getByText('Attend a regular business meeting.')).toBeInTheDocument();
  });

  // =========================================================================
  // Status Page Toggle Stage Type Tests
  // =========================================================================

  it('displays status page toggle stage type option', () => {
    render(<StageConfigModal {...defaultProps} />);
    expect(screen.getByText('Enable Status Page')).toBeInTheDocument();
    expect(screen.getByText('Activate the public status page for the prospect at this stage.')).toBeInTheDocument();
  });

  it('shows status page toggle config when selected', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Enable Status Page'));

    expect(screen.getByText(/enables the public status page/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/enable public status page at this stage/i)).toBeChecked();
  });

  it('says an enabling stage emails the link and overrides the pipeline setting', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Enable Status Page'));

    expect(screen.getByText(/they are emailed the link/i)).toBeInTheDocument();
    expect(screen.getByText(/overrides the pipeline.s public status page setting/i)).toBeInTheDocument();
  });

  it('a disabling stage sends nothing and asks for no message', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Enable Status Page'));
    await user.click(screen.getByLabelText(/enable public status page at this stage/i));

    expect(screen.getByText(/disables the public status page/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing is sent/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/message in the link email/i)).not.toBeInTheDocument();
  });

  it('saves status page toggle stage with correct config', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Enable Status Page'));
    await user.type(screen.getByLabelText(/stage name/i), 'Activate Status Page');
    await user.type(screen.getByLabelText(/message in the link email/i), 'Welcome! Track your progress here.');

    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Activate Status Page',
        stage_type: 'status_page_toggle',
        config: expect.objectContaining({
          enable_public_status: true,
          custom_message: 'Welcome! Track your progress here.',
        }) as unknown,
      })
    );
  });

  // =========================================================================
  // Automated Email Stage Type Tests
  // =========================================================================

  it('displays automated email stage type option', () => {
    render(<StageConfigModal {...defaultProps} />);
    expect(screen.getByText('Automated Email')).toBeInTheDocument();
    expect(screen.getByText('Send an automated email to the prospect at this stage.')).toBeInTheDocument();
  });

  it('shows email config sections when automated email is selected', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    expect(screen.getByLabelText('Email Subject')).toBeInTheDocument();
    expect(screen.getByText('Welcome Message')).toBeInTheDocument();
    expect(screen.getByText('Membership FAQ Link')).toBeInTheDocument();
    expect(screen.getByText('Next Meeting Details')).toBeInTheDocument();
    expect(screen.getByText('Application Tracker Link')).toBeInTheDocument();
  });

  it('saves automated email stage with correct config', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');

    // Subject should have a default value
    const subjectInput = screen.getByLabelText('Email Subject');
    await user.clear(subjectInput);
    await user.type(subjectInput, 'Welcome to Our Department!');

    // Welcome message is required when include_welcome is checked (default)
    await user.type(screen.getByLabelText('Welcome message content'), 'Hello!');

    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Welcome Email',
        stage_type: 'automated_email',
        config: expect.objectContaining({
          email_subject: 'Welcome to Our Department!',
          include_welcome: true,
        }) as unknown,
      })
    );
  });

  it('validates that email subject is required', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');

    // Clear the default subject
    const subjectInput = screen.getByLabelText('Email Subject');
    await user.clear(subjectInput);

    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText('Email subject is required')).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('can toggle optional email sections on and off', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // FAQ link should be unchecked by default, check it
    const faqCheckbox = screen.getByRole('checkbox', { name: 'Membership FAQ Link' });
    expect(faqCheckbox).not.toBeChecked();
    await user.click(faqCheckbox);

    // URL input should now appear
    expect(screen.getByLabelText('FAQ URL')).toBeInTheDocument();
  });

  it('can add custom sections', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    await user.click(screen.getByText('Add custom section'));

    // Custom section fields should appear
    expect(screen.getByText('Custom Section')).toBeInTheDocument();
  });

  it('can type in custom section title and content after adding', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.click(screen.getByText('Add custom section'));

    const titleInput = screen.getByLabelText('Custom section 1 title');
    const contentInput = screen.getByLabelText('Custom section 1 content');

    await user.type(titleInput, 'Important Info');
    await user.type(contentInput, 'Here is some custom content');

    expect(titleInput).toHaveValue('Important Info');
    expect(contentInput).toHaveValue('Here is some custom content');
  });

  it('can add multiple custom sections', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.click(screen.getByText('Add custom section'));
    await user.click(screen.getByText('Add custom section'));

    expect(screen.getByLabelText('Custom section 1 title')).toBeInTheDocument();
    expect(screen.getByLabelText('Custom section 2 title')).toBeInTheDocument();
  });

  it('can remove a custom section', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.click(screen.getByText('Add custom section'));

    expect(screen.getByText('Custom Section')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Remove custom section 1'));

    expect(screen.queryByText('Custom Section')).not.toBeInTheDocument();
  });

  it('preserves custom sections when editing an existing automated email stage', async () => {
    const user = userEvent.setup();
    const editingStage = {
      id: 'stage-1',
      pipeline_id: 'pipeline-1',
      name: 'Welcome Email',
      description: 'Send welcome info',
      stage_type: 'automated_email' as const,
      config: {
        email_subject: 'Welcome!',
        include_welcome: true,
        welcome_message: 'Hello there',
        include_faq_link: false,
        include_next_meeting: false,
        include_status_tracker: false,
        custom_sections: [{ id: 'existing-1', title: 'Parking Info', content: 'Park in lot B', enabled: true }],
      },
      sort_order: 0,
      is_required: true,
      notify_prospect_on_completion: false,
      public_visible: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    render(<StageConfigModal {...defaultProps} editingStage={editingStage} />);

    // Existing custom section should be visible with its data
    const titleInput = screen.getByLabelText('Custom section 1 title');
    expect(titleInput).toHaveValue('Parking Info');
    const contentInput = screen.getByLabelText('Custom section 1 content');
    expect(contentInput).toHaveValue('Park in lot B');

    // Should be able to add another custom section
    await user.click(screen.getByText('Add custom section'));
    expect(screen.getByLabelText('Custom section 2 title')).toBeInTheDocument();

    // Should be able to type in the new section
    const newTitleInput = screen.getByLabelText('Custom section 2 title');
    await user.type(newTitleInput, 'Dress Code');
    expect(newTitleInput).toHaveValue('Dress Code');
  });

  it('saves custom sections in the stage config when submitting', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    // Set required fields
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');
    await user.click(screen.getByText('Automated Email'));

    // Fill in welcome message (required when include_welcome is checked)
    await user.type(screen.getByLabelText('Welcome message content'), 'Welcome!');

    // Add a custom section
    await user.click(screen.getByText('Add custom section'));
    await user.type(screen.getByLabelText('Custom section 1 title'), 'Important');
    await user.type(screen.getByLabelText('Custom section 1 content'), 'Details here');

    // Save
    await user.click(screen.getByText('Add Stage'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    const customSections = emailConfigOf(savedData)?.custom_sections;
    expect(customSections).toHaveLength(1);
    expect(customSections?.[0]).toMatchObject({
      title: 'Important',
      content: 'Details here',
      enabled: true,
    });
  });

  it('saves once when Add Stage is double-clicked', async () => {
    // onSave fires the create request and returns before it lands, and the
    // dialog only unmounts on the re-render that follows. A second click
    // arriving in between posted the stage twice, which is how a pipeline ends
    // up with two identically named columns.
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Interest Meeting');
    const addStage = screen.getByText('Add Stage');
    await user.click(addStage);
    await user.click(addStage);

    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it('lets the stage be saved again after a save that threw', async () => {
    // onSave resolves false for a refusal; a throw is the unexpected path,
    // and it must not leave the double-click guard set for good.
    const user = userEvent.setup();
    const onSave = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Interest Meeting');
    await user.click(screen.getByText('Add Stage'));
    // The click handler does not await the save, so the guard resets a few
    // microtasks after the first click; keep clicking until it does, which a
    // stuck guard never allows.
    await waitFor(async () => {
      await user.click(screen.getByText('Add Stage'));
      expect(onSave).toHaveBeenCalledTimes(2);
    });
  });

  it('omits sort_order on a new stage so the server places it', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Interest Meeting');
    await user.click(screen.getByText('Add Stage'));

    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    expect(savedData).toBeDefined();
    expect(savedData).not.toHaveProperty('sort_order');
  });

  // =========================================================================
  // Section Order Tests
  // =========================================================================

  it('includes section_order in saved config for automated email stages', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');
    await user.type(screen.getByLabelText('Welcome message content'), 'Hello!');

    await user.click(screen.getByText('Add Stage'));

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    expect(emailConfigOf(savedData)?.section_order).toEqual(
      expect.arrayContaining(['welcome', 'faq_link', 'next_meeting', 'status_tracker'])
    );
    expect(emailConfigOf(savedData)?.section_order).toHaveLength(4);
  });

  it('adds custom section IDs to section_order when custom sections are added', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');
    await user.type(screen.getByLabelText('Welcome message content'), 'Hello!');

    // Add two custom sections
    await user.click(screen.getByText('Add custom section'));
    await user.click(screen.getByText('Add custom section'));

    await user.click(screen.getByText('Add Stage'));

    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    const sectionOrder = emailConfigOf(savedData)?.section_order;
    // 4 built-in + 2 custom
    expect(sectionOrder).toHaveLength(6);
    // First 4 are the built-in ones
    expect(sectionOrder?.slice(0, 4)).toEqual(['welcome', 'faq_link', 'next_meeting', 'status_tracker']);
  });

  it('removes custom section ID from section_order when section is deleted', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);

    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');
    await user.type(screen.getByLabelText('Welcome message content'), 'Hello!');

    // Add a custom section then remove it
    await user.click(screen.getByText('Add custom section'));
    await user.click(screen.getByLabelText('Remove custom section 1'));

    await user.click(screen.getByText('Add Stage'));

    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    // Should be back to just 4 built-in
    expect(emailConfigOf(savedData)?.section_order).toHaveLength(4);
  });

  it('handles editing a stage saved without section_order (backward compat)', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    const editingStage = {
      id: 'stage-old',
      pipeline_id: 'pipeline-1',
      name: 'Legacy Email',
      description: '',
      stage_type: 'automated_email' as const,
      config: {
        email_subject: 'Welcome!',
        include_welcome: true,
        welcome_message: 'Hello',
        include_faq_link: false,
        include_next_meeting: false,
        include_status_tracker: false,
        custom_sections: [{ id: 'cs-1', title: 'Info', content: 'Some info', enabled: true }],
        // NOTE: no section_order — simulates a stage saved before the feature
      },
      sort_order: 0,
      is_required: true,
      notify_prospect_on_completion: false,
      public_visible: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    render(<StageConfigModal {...defaultProps} onSave={onSave} editingStage={editingStage} />);

    // Sections should still render correctly
    expect(screen.getByLabelText('Custom section 1 title')).toHaveValue('Info');

    await user.click(screen.getByText('Update Stage'));

    const savedData = onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined;
    // section_order should be auto-populated with default + custom IDs
    expect(emailConfigOf(savedData)?.section_order).toEqual(
      expect.arrayContaining(['welcome', 'faq_link', 'next_meeting', 'status_tracker', 'cs-1'])
    );
    expect(emailConfigOf(savedData)?.section_order).toHaveLength(5);
  });

  // =========================================================================
  // Email Preview Tests
  // =========================================================================

  it('toggles email preview on and off', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // Preview should not be visible by default
    expect(screen.queryByTestId('email-preview')).not.toBeInTheDocument();

    // Click "Show Preview"
    await user.click(screen.getByText('Show Preview'));
    expect(screen.getByTestId('email-preview')).toBeInTheDocument();

    // Click "Hide Preview"
    await user.click(screen.getByText('Hide Preview'));
    expect(screen.queryByTestId('email-preview')).not.toBeInTheDocument();
  });

  it('shows enabled sections in email preview', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));
    await user.click(screen.getByText('Show Preview'));

    const preview = screen.getByTestId('email-preview');
    // Welcome is enabled by default
    expect(preview).toHaveTextContent('Hi Prospect');
    // Organization header
    expect(preview).toHaveTextContent('Organization Name');
  });

  it('shows custom sections in email preview', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // Add a custom section with content
    await user.click(screen.getByText('Add custom section'));
    await user.type(screen.getByLabelText('Custom section 1 title'), 'Parking');
    await user.type(screen.getByLabelText('Custom section 1 content'), 'Lot B');

    await user.click(screen.getByText('Show Preview'));

    const preview = screen.getByTestId('email-preview');
    expect(preview).toHaveTextContent('Parking');
    expect(preview).toHaveTextContent('Lot B');
  });

  it('hides disabled sections in email preview', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // Welcome is on by default, turn it off
    const welcomeCheckbox = screen.getByRole('checkbox', { name: 'Welcome Message' });
    await user.click(welcomeCheckbox);

    await user.click(screen.getByText('Show Preview'));

    const preview = screen.getByTestId('email-preview');
    // FAQ is also off by default, so we should see the fallback
    expect(preview).toHaveTextContent('Your membership application has been updated');
  });

  // =========================================================================
  // Event Linking Tests
  // =========================================================================

  it('fetches upcoming events when modal opens', async () => {
    render(<StageConfigModal {...defaultProps} />);
    await waitFor(() => {
      expect(mockGetEvents).toHaveBeenCalledWith(
        expect.objectContaining({
          end_after: expect.any(String) as string,
          include_cancelled: false,
        })
      );
    });
  });

  it('shows event type picker in meeting stage config', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));

    expect(screen.getByLabelText(/auto-link event type/i)).toBeInTheDocument();
  });

  it('shows next upcoming event preview when event type is selected in meeting stage', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));

    // Wait for events to load (select appears after loading completes)
    const eventTypeSelect = await screen.findByLabelText(/auto-link event type/i);
    // Ensure the mock data has been resolved and state updated
    await waitFor(() => {
      expect(mockGetEvents).toHaveBeenCalledWith(expect.objectContaining({ include_cancelled: false, limit: 100 }));
    });
    // Allow microtasks to flush so upcomingEvents state is set
    await new Promise((r) => {
      setTimeout(r, 0);
    });

    await user.selectOptions(eventTypeSelect, 'business_meeting');

    await waitFor(() => {
      expect(screen.getByText('March Business Meeting')).toBeInTheDocument();
    });
    expect(screen.getByText(/Station 1/)).toBeInTheDocument();
  });

  it('shows event type picker in automated email next meeting section', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // Enable the next meeting section
    const meetingCheckbox = screen.getByRole('checkbox', { name: 'Next Meeting Details' });
    await user.click(meetingCheckbox);

    expect(screen.getByLabelText(/pull from upcoming event/i)).toBeInTheDocument();
  });

  it('shows next upcoming event preview in automated email when event type is selected', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Automated Email'));

    // Wait for events to load
    await waitFor(() => {
      expect(mockGetEvents).toHaveBeenCalledWith(expect.objectContaining({ include_cancelled: false, limit: 100 }));
    });
    // Allow microtasks to flush so upcomingEvents state is set
    await new Promise((r) => {
      setTimeout(r, 0);
    });

    const meetingCheckbox = screen.getByRole('checkbox', { name: 'Next Meeting Details' });
    await user.click(meetingCheckbox);

    await user.selectOptions(screen.getByLabelText(/pull from upcoming event/i), 'training');

    await waitFor(() => {
      expect(screen.getByText('Spring Training Session')).toBeInTheDocument();
    });
    expect(screen.getByText(/Training Center/)).toBeInTheDocument();
  });

  it('shows no upcoming events message when no events match selected type', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));

    await waitFor(() => {
      expect(mockGetEvents).toHaveBeenCalledWith(expect.objectContaining({ include_cancelled: false, limit: 100 }));
    });

    // Select an event type with no upcoming events
    await user.selectOptions(screen.getByLabelText(/auto-link event type/i), 'ceremony');

    await waitFor(() => {
      expect(screen.getByText(/no upcoming ceremony events found/i)).toBeInTheDocument();
    });
  });

  // The email uses the saved event while it is upcoming and falls back to the
  // next of its type once it is not, so the preview must show that choice —
  // not the live next event, which is what hid a stale saved event before.
  const emailStageSaving = (savedEventId: string): PipelineStage => ({
    id: 'stage-email',
    pipeline_id: 'pipeline-1',
    name: 'Send Welcome Email',
    description: '',
    stage_type: 'automated_email' as const,
    config: {
      email_subject: 'Welcome',
      include_welcome: false,
      include_faq_link: false,
      include_next_meeting: true,
      next_meeting_event_type: 'recruitment',
      next_meeting_event_id: savedEventId,
      include_status_tracker: false,
      custom_sections: [],
    },
    sort_order: 0,
    is_required: true,
    notify_prospect_on_completion: false,
    public_visible: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const recruitmentEvents = [
    {
      ...mockUpcomingEvents[1],
      id: 'evt-sooner',
      title: 'Sooner Open House',
      event_type: 'recruitment',
      start_datetime: '2026-11-02T15:00:00Z',
      end_datetime: '2026-11-02T16:00:00Z',
    },
    {
      ...mockUpcomingEvents[1],
      id: 'evt-saved',
      title: 'November Interest Meeting',
      event_type: 'recruitment',
      start_datetime: '2026-11-10T00:00:00Z',
      end_datetime: '2026-11-10T01:00:00Z',
    },
  ];

  it('previews the saved event the email will use, not a sooner one', async () => {
    mockGetEvents.mockResolvedValue(recruitmentEvents);
    render(<StageConfigModal {...defaultProps} editingStage={emailStageSaving('evt-saved')} />);

    expect(await screen.findByText('November Interest Meeting')).toBeInTheDocument();
    expect(screen.getByText(/Saved event \(included in the email while it is upcoming\)/)).toBeInTheDocument();
    expect(screen.queryByText('Sooner Open House')).not.toBeInTheDocument();
  });

  it('previews the fallback event when the saved one has passed', async () => {
    mockGetEvents.mockResolvedValue(recruitmentEvents);
    render(<StageConfigModal {...defaultProps} editingStage={emailStageSaving('evt-long-gone')} />);

    expect(await screen.findByText('Sooner Open House')).toBeInTheDocument();
    expect(screen.getByText(/The saved event has passed or was cancelled/)).toBeInTheDocument();
  });

  it('never previews a draft event for the email', async () => {
    mockGetEvents.mockResolvedValue([{ ...recruitmentEvents[0], is_draft: true }, recruitmentEvents[1]]);
    render(<StageConfigModal {...defaultProps} editingStage={emailStageSaving('evt-long-gone')} />);

    expect(await screen.findByText('November Interest Meeting')).toBeInTheDocument();
    expect(screen.queryByText('Sooner Open House')).not.toBeInTheDocument();
  });

  // =========================================================================
  // All 12 Stage Types Present
  // =========================================================================

  it('shows all 12 stage type options', () => {
    render(<StageConfigModal {...defaultProps} />);
    expect(screen.getByText('Form Submission')).toBeInTheDocument();
    expect(screen.getByText('Document Upload')).toBeInTheDocument();
    expect(screen.getByText('Meeting')).toBeInTheDocument();
    expect(screen.getByText('Election / Vote')).toBeInTheDocument();
    expect(screen.getByText('Manual Approval')).toBeInTheDocument();
    expect(screen.getByText('Enable Status Page')).toBeInTheDocument();
    expect(screen.getByText('Automated Email')).toBeInTheDocument();
    expect(screen.getAllByText('Reference Check').length).toBeGreaterThan(0);
    expect(screen.getByText('Checklist')).toBeInTheDocument();
    expect(screen.getByText('Interview Requirement')).toBeInTheDocument();
    expect(screen.getByText('Multi-Signer Approval')).toBeInTheDocument();
    expect(screen.getByText('Medical Screening')).toBeInTheDocument();
  });

  // =========================================================================
  // Election Package Field Defaults (MP-08 pass 4)
  //
  // create_election_package reads an absent `package_fields` as "capture
  // everything" so an *existing* pipeline's data collection never narrows
  // silently. But that same fallback meant a brand-new, never-configured
  // election stage over-captured PII (phone/address/DOB) that
  // ElectionVoteConfig displays as unchecked. These assert the new stage
  // gets the UI's own displayed defaults persisted, while an existing
  // stage being edited keeps its (absent) package_fields untouched.
  // =========================================================================

  it('gives the Membership Vote preset the same field selection ElectionVoteConfig displays as checked', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Membership Vote'));

    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'election_vote',
        config: expect.objectContaining({
          package_fields: {
            include_email: true,
            include_phone: false,
            include_address: false,
            include_date_of_birth: false,
            include_documents: true,
            include_stage_history: true,
          },
        }) as unknown,
      })
    );
  });

  it('saves the follow-up answers choice with the package fields', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);
    await user.click(screen.getByText('Membership Vote'));

    const toggle = screen.getByRole('checkbox', { name: /Include follow-up form answers/ });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({
          package_fields: expect.objectContaining({ include_follow_up_answers: true }) as unknown,
        }) as unknown,
      })
    );
  });

  it('does not inject package_fields defaults when editing an existing election-vote stage that never had them', async () => {
    const user = userEvent.setup();
    const editingStage: PipelineStage = {
      id: 'stage-1',
      pipeline_id: 'pipeline-1',
      name: 'Membership Vote',
      description: '',
      stage_type: 'election_vote' as const,
      config: {
        voting_method: 'simple_majority',
        victory_condition: 'majority',
        eligible_voter_roles: ['member'],
        anonymous_voting: true,
        // No package_fields — the shape of any stage saved before this field
        // existed, which the backend must keep reading as "capture everything".
      },
      sort_order: 0,
      is_required: true,
      notify_prospect_on_completion: false,
      public_visible: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    render(<StageConfigModal {...defaultProps} editingStage={editingStage} />);

    // Untouched: the checkboxes render the UI's defaults locally, but nothing
    // has written them back into the saved config yet.
    expect(screen.getByLabelText('Include phone number')).not.toBeChecked();

    await user.click(screen.getByText('Update Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'election_vote',
      })
    );
    const saved = defaultProps.onSave.mock.calls[0]?.[0] as PipelineStageCreate;
    expect('package_fields' in saved.config).toBe(false);
  });
  // =========================================================================
  // Stage types creatable from the type picker
  //
  // Both of these were unsavable. `validate()` required `approver_roles`
  // (manual approval) and `eligible_voter_roles` (election vote) to be
  // non-empty, neither key has an input anywhere in this modal, and both
  // default to `[]` — so Save did nothing. Manual Approval is this modal's
  // default type and its error was never rendered, so it failed in silence;
  // only the quick-add presets, which seed the keys, could create either
  // stage. Nothing reads either key on the backend.
  // =========================================================================

  it('saves a manual approval stage, the type the modal opens on', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.type(screen.getByLabelText(/stage name/i), 'Coordinator Sign-off');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Coordinator Sign-off',
        stage_type: 'manual_approval',
      })
    );
  });

  it('saves an election vote stage picked from the type list', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Election / Vote'));
    await user.type(screen.getByLabelText(/stage name/i), 'Membership Vote');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Membership Vote',
        stage_type: 'election_vote',
      })
    );
  });

  it('still refuses an out-of-range supermajority percentage', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Election / Vote'));
    await user.type(screen.getByLabelText(/stage name/i), 'Membership Vote');
    await user.selectOptions(screen.getByLabelText(/victory condition/i), 'supermajority');
    await user.clear(screen.getByLabelText(/required percentage/i));
    await user.type(screen.getByLabelText(/required percentage/i), '150');
    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText('Victory percentage must be between 1 and 100')).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('refuses a fractional supermajority percentage', async () => {
    // The ballot item holds a whole percentage, and the backend refuses a
    // fraction at save; saying so here keeps the coordinator on the field.
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Election / Vote'));
    await user.type(screen.getByLabelText(/stage name/i), 'Membership Vote');
    await user.selectOptions(screen.getByLabelText(/victory condition/i), 'supermajority');
    await user.clear(screen.getByLabelText(/required percentage/i));
    await user.type(screen.getByLabelText(/required percentage/i), '75.5');
    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText('Victory percentage must be a whole number')).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('ignores a percentage left over after switching away from supermajority', async () => {
    // The field hides when the rule changes but keeps its value, and only
    // Supermajority reads it, so it must not block saving another rule.
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Election / Vote'));
    await user.type(screen.getByLabelText(/stage name/i), 'Membership Vote');
    await user.selectOptions(screen.getByLabelText(/victory condition/i), 'supermajority');
    await user.clear(screen.getByLabelText(/required percentage/i));
    await user.type(screen.getByLabelText(/required percentage/i), '75.5');
    await user.selectOptions(screen.getByLabelText(/victory condition/i), 'majority');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ stage_type: 'election_vote' }));
  });

  // =========================================================================
  // Meeting auto-advance needs an event to point at
  //
  // "Auto-advance when attendance is recorded" advances off attendance at the
  // *linked* event, and the matcher accepts nothing when no event is named.
  // Auto-Link Event Type starts at None, so the box was tickable on a stage it
  // could never move — and before the matcher was tightened it matched every
  // event instead, advancing a chief-interview stage on a fundraiser.
  // =========================================================================

  it('refuses to save a meeting stage set to auto-advance with no linked event', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Meeting with the Fire Chief');
    await user.click(screen.getByLabelText(/auto-advance when the event.s attendance is finalized/i));
    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText(/Choose an Auto-Link Event Type, or turn off auto-advance/)).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('saves that stage once an event type is chosen', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Meeting with the Fire Chief');
    await user.click(screen.getByLabelText(/auto-advance when the event.s attendance is finalized/i));
    await user.selectOptions(screen.getByLabelText(/auto-link event type/i), 'business_meeting');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'meeting',
        config: expect.objectContaining({
          auto_advance: true,
          linked_event_type: 'business_meeting',
        }) as unknown,
      })
    );
  });

  it('saves a meeting stage with no linked event when auto-advance is off', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Meeting'));
    await user.type(screen.getByLabelText(/stage name/i), 'Meeting with the Fire Chief');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(expect.objectContaining({ stage_type: 'meeting' }));
  });

  // =========================================================================
  // A form stage's auto-advance box
  //
  // The box decided nothing in either direction: ticked or un-ticked, a
  // submission advanced the applicant. Now it holds them. It renders checked
  // by default because the backend reads a missing key as on — the seeded
  // pipelines carry no config, so absence has to keep meaning the behaviour
  // those installations already have.
  // =========================================================================

  it('starts a new form stage with auto-advance on', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));

    expect(screen.getByLabelText(/auto-advance when form is submitted/i)).toBeChecked();
  });

  it('stores the opt-out when the box is un-ticked', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Form Submission'));
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/stage name/i), 'Application Received');
    await user.selectOptions(screen.getByRole('combobox'), 'form-1');
    await user.click(screen.getByLabelText(/auto-advance when form is submitted/i));
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'form_submission',
        config: expect.objectContaining({ auto_advance: false }) as unknown,
      })
    );
  });

  it('shows a stage saved with auto-advance off as off', async () => {
    const user = userEvent.setup();
    const editingStage = {
      id: 'stage-9',
      pipeline_id: 'pipeline-1',
      name: 'Application Received',
      description: '',
      stage_type: 'form_submission' as const,
      config: { form_id: 'form-1', form_name: 'New Member Application', auto_advance: false },
      sort_order: 0,
      is_required: true,
      notify_prospect_on_completion: false,
      public_visible: true,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };

    render(<StageConfigModal {...defaultProps} editingStage={editingStage} />);
    await waitFor(() => {
      expect(screen.getByRole('combobox')).toBeInTheDocument();
    });

    expect(screen.getByLabelText(/auto-advance when form is submitted/i)).not.toBeChecked();
    await user.click(screen.getByText('Update Stage'));
    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ auto_advance: false }) as unknown,
      })
    );
  });
});

describe('StageConfigModal multi-signer approver roles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockResolvedValue(mockUpcomingEvents);
    Element.prototype.scrollIntoView = vi.fn();
    mockGetRoles.mockReset();
    mockGetRoles.mockResolvedValue([
      { id: 'r1', slug: 'fire_chief', name: 'Fire Chief', priority: 100 },
      { id: 'r2', slug: 'president', name: 'President', priority: 90 },
      { id: 'r3', slug: 'member', name: 'Member', priority: 0 },
    ]);
  });

  const approverRows = () => screen.queryAllByLabelText(/^Approver position \d+$/);

  const openWithRows = async (user: ReturnType<typeof userEvent.setup>, rows: number) => {
    render(<StageConfigModal {...defaultProps} />);
    await user.click(screen.getByText('Multi-Signer Approval'));
    await user.type(screen.getByLabelText(/stage name/i), 'Officer Sign-Off');
    await screen.findByRole('button', { name: /add approver position/i });
    while (approverRows().length < rows) {
      await user.click(screen.getByRole('button', { name: /add approver position/i }));
    }
    for (const row of approverRows()) await user.selectOptions(row, '');
  };

  // A signer is matched by position slug, so a role typed by hand that named no
  // position ("chief" where the department has "fire_chief") was a signature
  // nobody could give. A blank row is one nobody could give either.
  it("offers the department's positions and saves the ones chosen, without blank rows", async () => {
    const user = userEvent.setup();
    await openWithRows(user, 3);
    expect(screen.queryAllByRole('option', { name: 'Member' })).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText('Approver position 1'), 'Fire Chief');
    await user.selectOptions(screen.getByLabelText('Approver position 3'), 'President');

    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'multi_approval',
        config: expect.objectContaining({ required_approvers: ['fire_chief', 'president'] }) as unknown,
      })
    );
  });

  it('refuses to save a stage whose approver rows are all blank', async () => {
    const user = userEvent.setup();
    await openWithRows(user, 2);

    await user.click(screen.getByText('Add Stage'));

    expect(screen.getAllByText('At least one approver position is required').length).toBeGreaterThan(0);
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('keeps a stored approver the department has no position for, marked as such', async () => {
    render(
      <StageConfigModal
        {...defaultProps}
        editingStage={
          {
            id: 's1',
            name: 'Officer Sign-Off',
            stage_type: 'multi_approval',
            config: { required_approvers: ['commodore'], require_notes: false, approval_order: 'any' },
            sort_order: 0,
            is_required: true,
          } as unknown as PipelineStage
        }
      />
    );

    expect(await screen.findByLabelText('Approver position 1')).toHaveDisplayValue(
      'Commodore (not a current position)'
    );
  });
});

describe('StageConfigModal refuses settings it would silently drop', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockResolvedValue(mockUpcomingEvents);
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
    Element.prototype.scrollIntoView = vi.fn();
  });

  const start = async (user: ReturnType<typeof userEvent.setup>, type: string) => {
    render(<StageConfigModal {...defaultProps} />);
    await user.click(screen.getByText(type));
    await user.type(screen.getByLabelText(/stage name/i), 'A stage');
  };

  it('an FAQ link ticked with no address, and a next meeting with nothing to say', async () => {
    const user = userEvent.setup();
    await start(user, 'Automated Email');
    await user.type(screen.getByLabelText('Email Subject'), 'Hello');
    await user.type(screen.getByLabelText('Welcome message content'), 'Welcome');
    await user.click(screen.getByRole('checkbox', { name: 'Membership FAQ Link' }));
    await user.click(screen.getByRole('checkbox', { name: 'Next Meeting Details' }));

    await user.click(screen.getByText('Add Stage'));

    expect(screen.getAllByText('Enter the FAQ link, or untick it').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Choose an event or enter the meeting details, or untick the next meeting')
    ).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });

  it('a timeout longer than the server accepts', async () => {
    const user = userEvent.setup();
    await start(user, 'Manual Approval');
    await user.click(screen.getByRole('checkbox', { name: /timeout/i }));
    const days = screen.getByDisplayValue('180');
    await user.clear(days);
    await user.type(days, '900');

    await user.click(screen.getByText('Add Stage'));

    expect(screen.getAllByText('Timeout override must be a whole number of days, up to 730').length).toBeGreaterThan(0);
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });
});

describe('StageConfigModal — linked email template', () => {
  const template = (overrides: Record<string, unknown>) => ({
    organization_id: 'org-1',
    template_type: 'custom',
    subject: 'Welcome aboard',
    html_body: '<p>Hi</p>',
    allow_attachments: false,
    is_active: true,
    available_variables: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  const emailStage: PipelineStage = {
    id: 'stage-1',
    pipeline_id: 'pipeline-1',
    name: 'Welcome Email',
    stage_type: 'automated_email',
    config: {
      email_subject: 'Welcome!',
      include_welcome: false,
      include_faq_link: false,
      include_next_meeting: false,
      include_status_tracker: false,
    },
    sort_order: 0,
    is_required: true,
    email_template_id: 'tmpl-custom',
    notify_prospect_on_completion: false,
    public_visible: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockResolvedValue([]);
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([
      template({ id: 'tmpl-custom', name: 'Applicant welcome' }),
      template({ id: 'tmpl-off', name: 'Old welcome', is_active: false }),
      template({ id: 'tmpl-system', name: 'Password Reset', template_type: 'password_reset' }),
    ]);
  });

  it('offers only switched-on custom templates', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);
    await user.click(screen.getByText('Automated Email'));

    const picker = await screen.findByLabelText('Email Template');
    await waitFor(() => expect(picker).toBeEnabled());
    const labels = Array.from((picker as HTMLSelectElement).options).map((o) => o.textContent);
    expect(labels).toEqual(['None — build the email from the sections below', 'Applicant welcome']);
  });

  it('saves the chosen template and no longer asks for a subject', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} />);
    await user.type(screen.getByLabelText(/stage name/i), 'Welcome Email');
    await user.click(screen.getByText('Automated Email'));
    await user.type(screen.getByLabelText('Welcome message content'), 'Welcome!');
    await user.clear(screen.getByLabelText('Email Subject'));

    const picker = await screen.findByLabelText('Email Template');
    await waitFor(() => expect(picker).toBeEnabled());
    await user.selectOptions(picker, 'tmpl-custom');
    expect(screen.queryByLabelText('Email Subject')).not.toBeInTheDocument();

    await user.click(screen.getByText('Add Stage'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ email_template_id: 'tmpl-custom' });
  });

  it('sends an explicit null when the link is removed from an existing stage', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} editingStage={emailStage} />);

    const picker = await screen.findByLabelText('Email Template');
    await waitFor(() => expect(picker).toHaveValue('tmpl-custom'));
    await user.selectOptions(picker, '');
    await user.click(screen.getByText('Update Stage'));

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ email_template_id: null });
  });

  it('keeps the existing link when templates cannot be listed', async () => {
    mockGetTemplates.mockReset();
    mockGetTemplates.mockRejectedValue({ isAxiosError: true, response: { status: 403, data: {} } });
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(true);
    render(<StageConfigModal {...defaultProps} onSave={onSave} editingStage={emailStage} />);

    expect(
      await screen.findByText('Choosing a template needs permission to manage email templates.')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Email Template')).toHaveValue('tmpl-custom');
    await user.click(screen.getByText('Update Stage'));

    expect(onSave.mock.calls[0]?.[0]).toMatchObject({ email_template_id: 'tmpl-custom' });
  });
});

describe('StageConfigModal follow-up form stage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
    mockGetForms.mockReset();
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockResolvedValue(mockUpcomingEvents);
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('saves the chosen form under follow_up_form_id, advancing on submit by default', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Follow-up Form'));
    await user.type(screen.getByLabelText(/stage name/i), 'Background Questionnaire');
    await user.selectOptions(await screen.findByLabelText('Form'), 'form-2');
    await user.type(screen.getByLabelText(/message in the link email/i), 'Before your interview, please.');
    await user.click(screen.getByText('Add Stage'));

    expect(defaultProps.onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        stage_type: 'follow_up_form',
        config: expect.objectContaining({
          follow_up_form_id: 'form-2',
          custom_message: 'Before your interview, please.',
          auto_advance: true,
        }) as unknown,
      })
    );
    const saved = (defaultProps.onSave.mock.calls[0]?.[0] as PipelineStageCreate).config;
    expect(saved).not.toHaveProperty('form_id');
  });

  it('refuses to save without a form', async () => {
    const user = userEvent.setup();
    render(<StageConfigModal {...defaultProps} />);

    await user.click(screen.getByText('Follow-up Form'));
    await user.type(screen.getByLabelText(/stage name/i), 'Background Questionnaire');
    await user.click(screen.getByText('Add Stage'));

    expect(screen.getByText('Select a form')).toBeInTheDocument();
    expect(defaultProps.onSave).not.toHaveBeenCalled();
  });
});

describe('StageConfigModal documents the applicant can upload', () => {
  const onSave = vi.fn();
  const stage = (config: object): PipelineStage => ({
    id: 'stage-1',
    pipeline_id: 'pipe-1',
    name: 'Paperwork',
    stage_type: 'document_upload',
    config: { required_document_types: ['Photo ID', 'Background Check'], allow_multiple: true, ...config },
    sort_order: 3,
    is_required: true,
    public_visible: true,
    notify_prospect_on_completion: false,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });
  const open = (config: object = {}) =>
    render(<StageConfigModal isOpen onClose={vi.fn()} onSave={onSave} editingStage={stage(config)} />);
  const saved = () => (onSave.mock.calls[0]?.[0] as PipelineStageCreate | undefined)?.config;

  beforeEach(() => {
    vi.clearAllMocks();
    onSave.mockReset();
    onSave.mockResolvedValue(true);
    mockGetTemplates.mockReset();
    mockGetTemplates.mockResolvedValue([]);
    mockGetForms.mockReset();
    mockGetForms.mockResolvedValue(mockForms);
    mockGetEvents.mockReset();
    mockGetEvents.mockResolvedValue(mockUpcomingEvents);
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('asks the applicant for nothing until a document is ticked', async () => {
    const user = userEvent.setup();
    open();

    expect(screen.getByRole('checkbox', { name: 'Applicant can upload document type 1' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Applicant can upload document type 1' }));
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(saved()).toMatchObject({ applicant_document_types: ['Photo ID'] });
  });

  it('keeps the tick on a document that is renamed', async () => {
    const user = userEvent.setup();
    open({ applicant_document_types: ['Photo ID'] });

    const name = screen.getByRole('textbox', { name: 'Document type 1' });
    await user.type(name, ' card');
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(saved()).toMatchObject({
      required_document_types: ['Photo ID card', 'Background Check'],
      applicant_document_types: ['Photo ID card'],
    });
  });

  it('drops the tick with the document it was on', async () => {
    const user = userEvent.setup();
    open({ applicant_document_types: ['Photo ID', 'Background Check'] });

    await user.click(screen.getByRole('button', { name: 'Remove document type 1' }));
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(saved()).toMatchObject({ applicant_document_types: ['Background Check'] });
  });

  it('does not require a document whose row was left blank', async () => {
    const user = userEvent.setup();
    open({ applicant_document_types: ['Photo ID'] });

    await user.click(screen.getByRole('button', { name: 'Add document type' }));
    await user.click(screen.getByRole('button', { name: /Save|Update/ }));

    await waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(saved()).toMatchObject({ required_document_types: ['Photo ID', 'Background Check'] });
  });
});
