/**
 * What the Forms page says is what happened: a refused change is reported in
 * the dialog that made it, every form is listed, and an archived form can be
 * brought back.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { FormDef, FormDetailDef } from '../services/api';

const mockGetForms = vi.fn();
const mockGetForm = vi.fn();
const mockGetSubmissions = vi.fn();
const mockUpdateForm = vi.fn();
const mockAddIntegration = vi.fn();

vi.mock('../services/api', () => ({
  formsService: {
    getForms: (...args: unknown[]) => mockGetForms(...args) as unknown,
    getForm: (...args: unknown[]) => mockGetForm(...args) as unknown,
    getSubmissions: (...args: unknown[]) => mockGetSubmissions(...args) as unknown,
    updateForm: (...args: unknown[]) => mockUpdateForm(...args) as unknown,
    addIntegration: (...args: unknown[]) => mockAddIntegration(...args) as unknown,
    getSummary: () =>
      Promise.resolve({
        total_forms: 1,
        published_forms: 1,
        draft_forms: 0,
        total_submissions: 1,
        submissions_this_month: 1,
        public_forms: 0,
      }),
  },
  organizationService: {
    getSettings: () =>
      Promise.resolve({ contact_info_visibility: {}, forms: { embed_allowed_origins: ['https://x.example'] } }),
  },
}));
vi.mock('../components/forms', () => ({
  FormBuilder: () => <div>Field builder</div>,
  FormRenderer: () => null,
  SubmissionViewer: () => null,
  FormResultsPanel: () => null,
}));
vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({ user: { id: 'u1', permissions: ['forms.manage'] }, checkPermission: () => true }),
}));

import FormsPage from './FormsPage';

const form: FormDef = {
  id: 'form-1',
  organization_id: 'org-1',
  name: 'Gear Request',
  category: 'operations',
  status: 'published',
  allow_multiple_submissions: true,
  require_authentication: true,
  notify_on_submission: false,
  is_public: false,
  allow_embed: false,
  version: 1,
  is_template: false,
  field_count: 1,
  submission_count: 1,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
};

const field = (id: string, label: string) => ({
  id,
  form_id: 'form-1',
  label,
  field_type: 'text',
  required: false,
  sort_order: 0,
  width: 'full',
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
});

const detail: FormDetailDef = {
  ...form,
  fields: [field('fld-name', 'Your name'), field('fld-email', 'Your email')],
  integrations: [
    {
      id: 'int-1',
      form_id: 'form-1',
      organization_id: 'org-1',
      target_module: 'events',
      integration_type: 'event_request',
      field_mappings: { 'fld-name': 'contact_name' },
      is_active: false,
      created_at: '2026-09-01T00:00:00Z',
      updated_at: '2026-09-01T00:00:00Z',
    },
  ],
};

const refusal = Object.assign(new Error('x'), {
  isAxiosError: true,
  response: { status: 400, data: { detail: 'The link would hide a required question.' } },
});

describe('FormsPage', () => {
  beforeEach(() => {
    mockGetForms.mockReset();
    mockGetForm.mockReset();
    mockGetSubmissions.mockReset();
    mockUpdateForm.mockReset();
    mockAddIntegration.mockReset();
    mockGetForms.mockResolvedValue({ forms: [form], total: 1, skip: 0, limit: 100 });
    mockGetForm.mockResolvedValue(detail);
    mockGetSubmissions.mockResolvedValue({ submissions: [], total: 0, skip: 0, limit: 500 });
    mockUpdateForm.mockResolvedValue({});
  });

  it('reports a refused sharing change in the Share dialog', async () => {
    mockUpdateForm.mockRejectedValue(refusal);
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);
    await user.click(await screen.findByRole('button', { name: 'Share' }));
    const dialog = screen.getByRole('dialog', { name: /Share Form/ });
    await user.click(within(dialog).getByRole('button', { name: 'Enable public access' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('The link would hide a required question.');
  });

  it('reports a refused form setting in the editor', async () => {
    mockUpdateForm.mockRejectedValue(refusal);
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);
    await user.click(await screen.findByRole('button', { name: 'Edit Fields' }));
    const editor = await screen.findByRole('dialog', { name: 'Gear Request' });
    await user.click(within(editor).getByRole('checkbox', { name: /One submission per person/ }));

    expect(await within(editor).findByRole('alert')).toHaveTextContent('The link would hide a required question.');
  });

  it('lists every form when there are more than one page of them', async () => {
    const all = Array.from({ length: 101 }, (_, i) => ({ ...form, id: `form-${i}`, name: `Form ${i}` }));
    mockGetForms.mockImplementation((params: { skip?: number; limit?: number }) => {
      const skip = params.skip ?? 0;
      const limit = params.limit ?? 100;
      return Promise.resolve({ forms: all.slice(skip, skip + limit), total: 101, skip, limit });
    });
    renderWithRouter(<FormsPage />);

    expect(await screen.findByText('Form 100')).toBeInTheDocument();
  });

  it('counts one field and one submission in the singular', async () => {
    renderWithRouter(<FormsPage />);

    expect(await screen.findByText('1 field')).toBeInTheDocument();
    expect(screen.getByText('1 submission')).toBeInTheDocument();
  });

  it('brings an archived form back as a draft', async () => {
    mockGetForms.mockResolvedValue({ forms: [{ ...form, status: 'archived' }], total: 1, skip: 0, limit: 100 });
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);
    await user.click(await screen.findByRole('button', { name: 'Restore' }));

    expect(mockUpdateForm).toHaveBeenCalledWith('form-1', { status: 'draft' });
  });
});

describe('FormsPage integrations dialog', () => {
  beforeEach(() => {
    mockGetForms.mockReset();
    mockGetForm.mockReset();
    mockGetSubmissions.mockReset();
    mockAddIntegration.mockReset();
    mockGetForms.mockResolvedValue({ forms: [form], total: 1, skip: 0, limit: 100 });
    mockGetForm.mockResolvedValue(detail);
    mockGetSubmissions.mockResolvedValue({ submissions: [], total: 0, skip: 0, limit: 500 });
  });

  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    renderWithRouter(<FormsPage />);
    await user.click(await screen.findByRole('button', { name: 'Integrations' }));
    return screen.findByRole('dialog', { name: 'Integrations' });
  };

  it('does not head a switched-off integration "Active", and names what each field fills', async () => {
    const dialog = await open(userEvent.setup());

    expect(within(dialog).queryByText('Active Integrations')).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Inactive/)).toBeInTheDocument();
    expect(within(dialog).queryByText('contact_name')).not.toBeInTheDocument();
    expect(within(dialog).getByText('Contact Name')).toBeInTheDocument();
  });

  it('refuses one form field for two targets instead of dropping the first', async () => {
    const user = userEvent.setup();
    const dialog = await open(user);
    await user.selectOptions(within(dialog).getByLabelText(/First Name/), 'fld-name');
    await user.selectOptions(within(dialog).getByLabelText(/Last Name/), 'fld-name');
    await user.selectOptions(within(dialog).getByLabelText(/Email/), 'fld-email');
    await user.click(within(dialog).getByRole('button', { name: 'Add Integration' }));

    expect(within(dialog).getByRole('alert')).toHaveTextContent('"Your name" can fill only one of');
    expect(mockAddIntegration).not.toHaveBeenCalled();
  });

  it('says how many submissions its counts cover', async () => {
    const processed = {
      id: 's1',
      organization_id: 'org-1',
      form_id: 'form-1',
      submitted_at: '2026-09-01T00:00:00Z',
      data: {},
      is_public_submission: false,
      integration_processed: true,
      integration_result: { event_request: { success: true } },
      created_at: '2026-09-01T00:00:00Z',
    };
    mockGetSubmissions.mockResolvedValue({ submissions: [processed], total: 812, skip: 0, limit: 500 });
    const dialog = await open(userEvent.setup());

    expect(within(dialog).getByText('Counted over the newest 500 of 812 submissions.')).toBeInTheDocument();
  });
});
