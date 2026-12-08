/**
 * App review B13 pass 8: forms in the "Other" category can be found and
 * created, and the Preview tab offers another response only where the form
 * takes one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';
import type { FormDef } from '../services/api';

const mockGetForms = vi.fn();
const mockGetForm = vi.fn();
vi.mock('../services/api', () => ({
  formsService: {
    getForms: (...args: unknown[]) => mockGetForms(...args) as unknown,
    getForm: (...args: unknown[]) => mockGetForm(...args) as unknown,
    getSummary: () =>
      Promise.resolve({
        total_forms: 1,
        published_forms: 1,
        draft_forms: 0,
        total_submissions: 0,
        submissions_this_month: 0,
        public_forms: 0,
      }),
  },
}));

vi.mock('../components/forms', () => ({
  FormBuilder: () => null,
  FormRenderer: ({ allowResubmit }: { allowResubmit?: boolean }) => (
    <div>{allowResubmit ? 'Renderer offers another response' : 'Renderer offers one response'}</div>
  ),
  SubmissionViewer: () => null,
  FormResultsPanel: () => null,
}));

vi.mock('../hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
vi.mock('../stores/authStore', () => ({
  useAuthStore: () => ({
    user: { id: 'u1', permissions: ['forms.manage'] },
    checkPermission: () => true,
  }),
}));

import FormsPage from './FormsPage';

const onePerPerson: FormDef = {
  id: 'form-1',
  organization_id: 'org-1',
  name: 'Annual Gear Survey',
  category: 'other',
  status: 'published',
  allow_multiple_submissions: false,
  require_authentication: true,
  notify_on_submission: false,
  is_public: false,
  allow_embed: false,
  version: 1,
  is_template: false,
  created_at: '2026-09-01T00:00:00Z',
  updated_at: '2026-09-01T00:00:00Z',
};

describe('FormsPage pass 8', () => {
  beforeEach(() => {
    mockGetForms.mockReset();
    mockGetForm.mockReset();
    mockGetForms.mockResolvedValue({ forms: [onePerPerson], total: 1 });
    mockGetForm.mockResolvedValue({ ...onePerPerson, fields: [], integrations: [] });
  });

  it('filters the list to the Other category', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);

    await user.selectOptions(await screen.findByLabelText('Filter by category'), 'Other');

    expect(mockGetForms).toHaveBeenLastCalledWith(expect.objectContaining({ category: 'Other' }));
  });

  it('creates a form in the Other category', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);

    await user.click(await screen.findByRole('button', { name: 'Create Form' }));
    const dialog = screen.getByRole('dialog', { name: 'Create Form' });

    expect(
      within(within(dialog).getByLabelText('Category')).getByRole('option', { name: 'Other' })
    ).toBeInTheDocument();
  });

  it('does not offer another response in the preview of a one-per-person form', async () => {
    const user = userEvent.setup();
    renderWithRouter(<FormsPage />);

    await user.click(await screen.findByRole('button', { name: /Edit Fields/ }));
    const editor = await screen.findByRole('dialog', { name: 'Annual Gear Survey' });
    await user.click(within(editor).getByRole('tab', { name: 'Preview & Submit' }));

    expect(within(editor).getByText('Renderer offers one response')).toBeInTheDocument();
  });
});
