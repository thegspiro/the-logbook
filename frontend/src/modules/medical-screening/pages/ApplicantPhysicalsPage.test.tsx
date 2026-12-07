/**
 * The physicals page an applicant's private link opens (owner decision
 * 2026-12-05): the same content members read, reached without an account, with
 * its forms downloaded by the link's own token.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import type { ScreeningInfoPage } from '../types';

const getInfoPage = vi.fn();

vi.mock('../services/api', () => ({
  publicScreeningInfoService: {
    getInfoPage: (...a: unknown[]) => getInfoPage(...a) as unknown,
    documentUrl: (token: string, id: string) => `/api/public/v1/physicals/${token}/documents/${id}`,
  },
}));

import { ApplicantPhysicalsPage } from './ApplicantPhysicalsPage';

const TOKEN = 'eyJwYXlsb2FkIjoxfQ.c2lnbmF0dXJlLXZhbHVl';

const PAGE: ScreeningInfoPage = {
  is_configured: true,
  office_name: 'Northside Occupational Health',
  address_line1: '250 Hospital Drive',
  address_line2: null,
  city: 'Anytown',
  state: 'CA',
  zip_code: '90210',
  phone: null,
  email: null,
  hours: null,
  scheduling_instructions: null,
  preparation_instructions: 'Bring photo ID.',
  general_information: null,
  faq_entries: [],
  content_format: 'text',
  updated_at: null,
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
  documents_folder_id: null,
  admin_hours_category_id: null,
};

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/physicals/:token" element={<ApplicantPhysicalsPage />} />
      </Routes>
    </MemoryRouter>
  );

const refusedWith = (status: number | undefined) =>
  Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: status === undefined ? undefined : { status, data: { detail: 'Not found' } },
  });

describe('ApplicantPhysicalsPage', () => {
  beforeEach(() => {
    getInfoPage.mockReset();
    getInfoPage.mockResolvedValue(PAGE);
  });

  it('loads the page by the token in the link and shows the office', async () => {
    renderAt(`/physicals/${TOKEN}`);

    expect(await screen.findByText('Northside Occupational Health')).toBeInTheDocument();
    expect(screen.getByText('Bring photo ID.')).toBeInTheDocument();
    expect(getInfoPage).toHaveBeenCalledWith(TOKEN);
  });

  it('downloads a form by a plain link carrying the same token', async () => {
    renderAt(`/physicals/${TOKEN}`);

    const link = await screen.findByRole('link', { name: 'Download Medical History Questionnaire' });
    expect(link).toHaveAttribute('href', `/api/public/v1/physicals/${TOKEN}/documents/doc-1`);
  });

  it('offers no editing, which belongs to a signed-in officer', async () => {
    renderAt(`/physicals/${TOKEN}`);

    await screen.findByText('Northside Occupational Health');
    expect(screen.queryByRole('link', { name: /edit this page/i })).not.toBeInTheDocument();
  });

  it('says the link is no longer active when the server refuses it', async () => {
    getInfoPage.mockRejectedValue(refusedWith(404));

    renderAt(`/physicals/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Link No Longer Active' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('does not call a live link dead when the server cannot be reached', async () => {
    getInfoPage.mockRejectedValueOnce(refusedWith(undefined)).mockResolvedValueOnce(PAGE);

    renderAt(`/physicals/${TOKEN}`);

    expect(await screen.findByRole('heading', { name: 'Page Unavailable' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Northside Occupational Health')).toBeInTheDocument();
  });
});
