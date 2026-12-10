/**
 * The stage editor checks a chosen form's fields against what the pipeline
 * needs. Each pick starts a check, and the answers can arrive in any order: a
 * slow answer for the form chosen first used to replace the answer for the
 * form chosen after it, so the editor said the wrong form's fields were
 * missing, or present.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FormPipelineValidation } from '../types';

const mockGetForms = vi.fn();
const mockValidate = vi.fn();

vi.mock('@/services/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/api')>()),
  emailTemplatesService: { getTemplates: () => Promise.resolve([]) },
}));

vi.mock('@/services/formsServices', () => ({
  formsService: { getForms: (...args: unknown[]) => mockGetForms(...args) as unknown },
}));

vi.mock('@/services/eventServices', () => ({
  eventService: {
    getEvents: () => Promise.resolve([]),
    getVisibleEventTypesWithCategories: () => Promise.resolve({ visible_event_types: [], custom_event_categories: [] }),
  },
}));

vi.mock('../services/api', () => ({
  pipelineService: {
    validateFormForPipeline: (...args: unknown[]) => mockValidate(...args) as unknown,
  },
}));

import { StageConfigModal } from './StageConfigModal';

const form = (id: string, name: string) => ({
  id,
  organization_id: 'org-1',
  name,
  category: '',
  status: 'published',
  allow_multiple_submissions: false,
  require_authentication: false,
  notify_on_submission: false,
  is_public: true,
  allow_embed: false,
  version: 1,
  is_template: false,
  field_count: 3,
  submission_count: 0,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const field = (label: string) => ({ field_id: label, label, method: 'label' });

const complete: FormPipelineValidation = {
  valid: true,
  mapped_fields: { first_name: field('First'), last_name: field('Last'), email: field('Email') },
  missing_required: [],
  suggestions: [],
};

const incomplete: FormPipelineValidation = {
  valid: false,
  mapped_fields: {},
  missing_required: ['first_name', 'last_name', 'email'],
  suggestions: [],
};

describe('StageConfigModal form check', () => {
  beforeEach(() => {
    mockGetForms.mockReset();
    mockGetForms.mockResolvedValue({
      forms: [form('form-1', 'Old Interest Card'), form('form-2', 'Membership Application')],
      total: 2,
      skip: 0,
      limit: 200,
    });
    mockValidate.mockReset();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it('shows the check for the form chosen last, whichever answer arrives last', async () => {
    const answers = new Map<string, (result: FormPipelineValidation) => void>();
    mockValidate.mockImplementation(
      (formId: string) =>
        new Promise<FormPipelineValidation>((resolve) => {
          answers.set(formId, resolve);
        })
    );
    const user = userEvent.setup();
    render(<StageConfigModal isOpen onClose={vi.fn()} onSave={vi.fn().mockResolvedValue(true)} />);

    await user.click(screen.getByText('Form Submission'));
    const picker = await screen.findByRole('combobox');
    expect(await screen.findByText('Membership Application')).toBeInTheDocument();
    await user.selectOptions(picker, 'form-1');
    await user.selectOptions(picker, 'form-2');

    answers.get('form-2')?.(complete);
    expect(await screen.findByText('All required fields detected')).toBeInTheDocument();
    answers.get('form-1')?.(incomplete);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByText('All required fields detected')).toBeInTheDocument();
    expect(screen.queryByText('Missing required fields')).not.toBeInTheDocument();
  });

  it('keeps showing the check in progress when an earlier form’s answer arrives first', async () => {
    const answers = new Map<string, (result: FormPipelineValidation) => void>();
    mockValidate.mockImplementation(
      (formId: string) =>
        new Promise<FormPipelineValidation>((resolve) => {
          answers.set(formId, resolve);
        })
    );
    const user = userEvent.setup();
    render(<StageConfigModal isOpen onClose={vi.fn()} onSave={vi.fn().mockResolvedValue(true)} />);

    await user.click(screen.getByText('Form Submission'));
    const picker = await screen.findByRole('combobox');
    expect(await screen.findByText('Membership Application')).toBeInTheDocument();
    await user.selectOptions(picker, 'form-1');
    await user.selectOptions(picker, 'form-2');

    answers.get('form-1')?.(incomplete);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(screen.getByText('Checking field compatibility...')).toBeInTheDocument();
    expect(screen.queryByText('Missing required fields')).not.toBeInTheDocument();
  });
});
