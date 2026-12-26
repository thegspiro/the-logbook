/**
 * The physicals information page every member reads (owner decision
 * 2026-12-02): the office, how to schedule, what to bring, the FAQ and the
 * forms in the Medical Screening documents folder.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ScreeningInfoPage } from '../types';
import { useAuthStore } from '../../../stores/authStore';

const getInfoPage = vi.fn();
const getMyScreenings = vi.fn();
const downloadDocument = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getInfoPage: (...a: unknown[]) => getInfoPage(...a) as unknown,
    getMyScreenings: (...a: unknown[]) => getMyScreenings(...a) as unknown,
  },
}));
vi.mock('../../../services/documentsService', () => ({
  documentsService: {
    downloadDocument: (...a: unknown[]) => downloadDocument(...a) as unknown,
  },
}));

import { PhysicalsInfoPage } from './PhysicalsInfoPage';

const EMPTY_PAGE: ScreeningInfoPage = {
  is_configured: false,
  office_name: null,
  address_line1: null,
  address_line2: null,
  city: null,
  state: null,
  zip_code: null,
  phone: null,
  email: null,
  hours: null,
  scheduling_instructions: null,
  preparation_instructions: null,
  general_information: null,
  faq_entries: [],
  content_format: 'text',
  updated_at: null,
  documents: [],
  documents_folder_id: null,
  admin_hours_category_id: null,
};

const FILLED_PAGE: ScreeningInfoPage = {
  ...EMPTY_PAGE,
  is_configured: true,
  office_name: 'Northside Occupational Health',
  address_line1: '250 Hospital Drive',
  city: 'Anytown',
  state: 'CA',
  zip_code: '90210',
  phone: '(555) 010-2000',
  email: 'clinic@example.org',
  hours: 'Mon-Fri 7:30 AM - 3:30 PM',
  scheduling_instructions: 'Book at https://example.org/book.',
  preparation_instructions: 'Bring photo ID.',
  faq_entries: [{ question: 'Do I need to fast?', answer: 'Yes, for 8 hours.' }],
  documents: [
    {
      id: 'doc-1',
      name: 'Medical History Questionnaire',
      description: null,
      file_name: 'history.pdf',
      file_size: 1000,
      file_type: 'application/pdf',
    },
  ],
  documents_folder_id: 'folder-1',
};

const signInWith = (permissions: string[]): void =>
  useAuthStore.setState({
    user: {
      id: 'me',
      username: 'member',
      email: 'member@example.com',
      organization_id: 'org-1',
      timezone: 'America/New_York',
      roles: [],
      positions: [],
      rank: null,
      membership_type: 'active',
      permissions,
      is_active: true,
      email_verified: true,
      mfa_enabled: false,
      password_expired: false,
      must_change_password: false,
      bottom_nav_slots: null,
    },
  });

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/medical-screening/info']}>
      <PhysicalsInfoPage />
    </MemoryRouter>
  );

describe('PhysicalsInfoPage', () => {
  beforeEach(() => {
    getInfoPage.mockReset();
    getMyScreenings.mockReset();
    downloadDocument.mockReset();
    getInfoPage.mockResolvedValue(FILLED_PAGE);
    // No requirement applies, so "Your physicals" stays out of these tests;
    // MyPhysicalsPanel.test.tsx covers it.
    getMyScreenings.mockResolvedValue({ items: [], claims_admin_hours: false });
    downloadDocument.mockResolvedValue({ blob: new Blob(['pdf']), filename: 'Medical-History-Questionnaire.pdf' });
    signInWith([]);
  });

  it('announces that it is loading', () => {
    getInfoPage.mockReturnValue(new Promise(() => {}));
    render(
      <MemoryRouter>
        <PhysicalsInfoPage />
      </MemoryRouter>
    );
    // The marker is what makes RouteAnnouncer wait for the page to load.
    expect(screen.getByRole('status', { name: 'Loading physicals information' })).toHaveAttribute(
      'data-loading-indicator'
    );
  });

  it('keeps the member\u2019s own physicals when the information page fails to load', async () => {
    // "Your physicals" has its own request; a failed page read must not take
    // away booking an appointment or marking one done.
    getInfoPage.mockRejectedValue(new Error('boom'));
    getMyScreenings.mockResolvedValue({
      items: [
        {
          requirement_id: 'req-1',
          requirement_name: 'Annual physical',
          is_compliant: false,
          expiring_soon: false,
          due_date: '2026-12-20',
          in_grace_period: false,
          last_done: null,
          self_recorded: false,
          appointment: null,
        },
      ],
      claims_admin_hours: false,
    });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Your physicals' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(getMyScreenings).toHaveBeenCalledTimes(1);
  });

  it('shows the office, how to reach it and the instructions', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Northside Occupational Health' })).toBeInTheDocument();
    expect(screen.getByText('250 Hospital Drive')).toBeInTheDocument();
    expect(screen.getByText('Anytown, CA 90210')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '(555) 010-2000' })).toHaveAttribute('href', 'tel:5550102000');
    expect(screen.getByRole('link', { name: 'clinic@example.org' })).toHaveAttribute(
      'href',
      'mailto:clinic@example.org'
    );
    expect(screen.getByRole('heading', { name: 'How to schedule' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'https://example.org/book' })).toBeInTheDocument();
    expect(screen.getByText('Bring photo ID.')).toBeInTheDocument();
  });

  it('says when the page was last updated, in the member\u2019s timezone', async () => {
    // 03:00 UTC on Dec 2 is still Dec 1 in New York, the signed-in timezone.
    getInfoPage.mockResolvedValue({ ...FILLED_PAGE, updated_at: '2026-12-02T03:00:00Z' });
    renderPage();

    expect(await screen.findByText('Last updated 12/1/2026')).toBeInTheDocument();
  });

  it('shows no date before the page has ever been saved', async () => {
    getInfoPage.mockResolvedValue(EMPTY_PAGE);
    renderPage();

    expect(await screen.findByText('Nothing posted yet')).toBeInTheDocument();
    expect(screen.queryByText(/Last updated/)).not.toBeInTheDocument();
  });

  it('shows a formatted page as formatted, cleaned again in the browser', async () => {
    getInfoPage.mockResolvedValue({
      ...FILLED_PAGE,
      content_format: 'html',
      preparation_instructions:
        '<ul><li><strong>Photo ID</strong></li><li>Glasses</li></ul><img src=x onerror="alert(1)"><script>bad()</script>',
    });
    renderPage();

    const region = await screen.findByRole('region', { name: 'What to bring and how to prepare' });
    expect(
      within(region)
        .getAllByRole('listitem')
        .map((item) => item.textContent)
    ).toEqual(['Photo ID', 'Glasses']);
    expect(within(region).getByText('Photo ID').tagName).toBe('STRONG');
    expect(region.innerHTML).not.toContain('<img');
    expect(region.innerHTML).not.toContain('script');
  });

  it('shows a plain page as typed, so text that looks like markup is not markup', async () => {
    getInfoPage.mockResolvedValue({ ...FILLED_PAGE, preparation_instructions: 'Bring <b>two</b> forms' });
    renderPage();

    const region = await screen.findByRole('region', { name: 'What to bring and how to prepare' });
    expect(region).toHaveTextContent('Bring <b>two</b> forms');
    expect(region.innerHTML).not.toContain('<b>');
  });

  it('opens an FAQ answer from its question', async () => {
    const user = userEvent.setup();
    renderPage();

    const question = await screen.findByRole('button', { name: 'Do I need to fast?' });
    expect(question).toHaveAttribute('aria-expanded', 'false');
    await user.click(question);
    expect(question).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Yes, for 8 hours.')).toBeInTheDocument();
  });

  it('downloads a form through the documents service', async () => {
    const user = userEvent.setup();
    const createObjectURL = vi.fn(() => 'blob:form');
    const revokeObjectURL = vi.fn();
    // jsdom has neither; restored afterwards so no later test inherits them.
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    try {
      renderPage();

      await user.click(await screen.findByRole('button', { name: 'Download Medical History Questionnaire' }));

      expect(downloadDocument).toHaveBeenCalledWith('doc-1', 'history.pdf');
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:form');
    } finally {
      Object.assign(URL, original);
    }
  });

  it('says so when a download fails', async () => {
    const user = userEvent.setup();
    downloadDocument.mockRejectedValue(new Error('Network Error'));
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Download Medical History Questionnaire' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/download Medical History Questionnaire/);
  });

  it('tells a member nothing is posted yet, without offering to edit', async () => {
    getInfoPage.mockResolvedValue(EMPTY_PAGE);
    renderPage();

    expect(await screen.findByText('Nothing posted yet')).toBeInTheDocument();
    expect(screen.getByText(/Ask your medical officer/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Edit this page/ })).not.toBeInTheDocument();
  });

  it('offers a medical officer the editor', async () => {
    signInWith(['medical_screening.manage']);
    getInfoPage.mockResolvedValue(EMPTY_PAGE);
    renderPage();

    expect(await screen.findByRole('link', { name: /Edit this page/ })).toHaveAttribute(
      'href',
      '/medical-screening?tab=info'
    );
  });

  it('reports a failed load and retries on request', async () => {
    const user = userEvent.setup();
    getInfoPage.mockRejectedValueOnce(new Error('Network Error'));
    renderPage();

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Northside Occupational Health' })).toBeInTheDocument();
    expect(getInfoPage).toHaveBeenCalledTimes(2);
  });
});
