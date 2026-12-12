/**
 * `?tab=templates&template=<type>` opens that template, and `?tab=recipients`
 * shows the Recipients tab. The Recipients tab links each message to its own
 * template; before this the link could only land on the list, with whichever
 * template was selected last.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderWithRouter } from '../../../test/utils';

const { state, shiftReminder, passwordReset, mockSelectTemplate } = vi.hoisted(() => {
  const template = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    id,
    name,
    template_type: id,
    subject: name,
    html_body: '<p>Body</p>',
    is_active: true,
    attachments: [],
    ...extra,
  });
  const shift = template('shift_reminder', 'Shift Reminder');
  const reset = template('password_reset', 'Password Reset', { always_sent: true });
  // Widens the field so a test can select another template, or start with
  // none. A declared union narrows back to the template it is initialised
  // with, and a cast is one the linter's compiler calls unnecessary.
  const selectable = (t: Record<string, unknown> | null): Record<string, unknown> | null => t;
  const update = vi.fn();
  const select = vi.fn();
  return {
    mockSelectTemplate: select,
    shiftReminder: shift,
    passwordReset: reset,
    state: {
      templates: [shift, reset],
      selectedTemplate: selectable(shift),
      preview: null,
      isLoading: false,
      isSaving: false,
      isPreviewing: false,
      error: null,
      fetchTemplates: vi.fn(),
      selectTemplate: (...args: unknown[]) => select(...args) as unknown,
      updateTemplate: (...args: unknown[]) => update(...args) as unknown,
      previewTemplate: vi.fn(),
      clearPreview: vi.fn(),
      clearError: vi.fn(),
    },
  };
});

vi.mock('../store/emailTemplatesStore', () => {
  const useEmailTemplatesStore = Object.assign(() => state, { getState: () => state });
  return { useEmailTemplatesStore };
});

vi.mock('../store/officersStore', () => ({
  useOfficersStore: (selector: (s: unknown) => unknown) => selector({ variables: [], fetchOfficers: vi.fn() }),
}));

vi.mock('../store/footersStore', () => ({
  useFootersStore: (selector: (s: unknown) => unknown) =>
    selector({ footers: [], defaultKey: null, fetchFooters: vi.fn() }),
}));

vi.mock('../hooks/useTemplateDraft', () => ({
  useTemplateDraft: () => ({ isDirty: false, hasValidationErrors: false }),
}));

vi.mock('../../../services/api', () => ({
  emailTemplatesService: {},
  userService: { getUsers: () => Promise.resolve([]) },
}));

vi.mock('../components/TemplateEditor', () => ({ TemplateEditor: () => null }));
vi.mock('../components/TemplateBackupsPanel', () => ({ TemplateBackupsPanel: () => null }));
vi.mock('../components/TemplatePreview', () => ({ TemplatePreview: () => null }));
vi.mock('../components/EmailLinkReachabilityNotice', () => ({ EmailLinkReachabilityNotice: () => null }));

vi.mock('../components/RecipientsPanel', () => ({ default: () => <p>Recipients panel</p> }));

import EmailTemplatesPage from './EmailTemplatesPage';

const visit = (search: string) => window.history.pushState({}, '', `/communications/email-templates${search}`);

describe('EmailTemplatesPage template link', () => {
  beforeEach(() => {
    mockSelectTemplate.mockReset();
    state.selectedTemplate = shiftReminder;
  });

  it('selects the template the link names', async () => {
    visit('?tab=templates&template=password_reset');
    renderWithRouter(<EmailTemplatesPage />);

    await waitFor(() => expect(mockSelectTemplate).toHaveBeenCalledWith(passwordReset));
  });

  it('is not overridden by the default selection on a fresh visit', async () => {
    state.selectedTemplate = null;
    visit('?tab=templates&template=password_reset');
    renderWithRouter(<EmailTemplatesPage />);

    await waitFor(() => expect(mockSelectTemplate).toHaveBeenCalledWith(passwordReset));
    expect(mockSelectTemplate).not.toHaveBeenCalledWith(shiftReminder);
  });

  it('still selects the first template when the link names none the department has', async () => {
    state.selectedTemplate = null;
    visit('?tab=templates&template=not_a_template');
    renderWithRouter(<EmailTemplatesPage />);

    await waitFor(() => expect(mockSelectTemplate).toHaveBeenCalledWith(shiftReminder));
  });

  it('applies the link once, so another template can be picked afterwards', async () => {
    visit('?tab=templates&template=password_reset');
    const { rerender } = renderWithRouter(<EmailTemplatesPage />);
    await waitFor(() => expect(mockSelectTemplate).toHaveBeenCalledTimes(1));

    rerender(<EmailTemplatesPage />);

    expect(mockSelectTemplate).toHaveBeenCalledTimes(1);
  });

  it('leaves the selection alone for a type the department has no template for', async () => {
    visit('?tab=templates&template=not_a_template');
    renderWithRouter(<EmailTemplatesPage />);

    await screen.findByRole('navigation', { name: 'Email settings sections' });
    expect(mockSelectTemplate).not.toHaveBeenCalled();
  });

  it('renders the Recipients tab at ?tab=recipients', async () => {
    visit('?tab=recipients');
    renderWithRouter(<EmailTemplatesPage />);

    expect(await screen.findByText('Recipients panel')).toBeInTheDocument();
    expect(mockSelectTemplate).not.toHaveBeenCalled();
  });
});
