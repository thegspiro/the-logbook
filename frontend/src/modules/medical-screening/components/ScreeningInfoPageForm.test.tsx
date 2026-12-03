/**
 * The officer's editor for the physicals information page.
 *
 * A replace: every field goes on every save and a cleared box goes as `null`
 * (CLAUDE.md pitfall #1, update half) — an omitted key would leave the old
 * value behind a success toast.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { ScreeningInfoPage, ScreeningInfoPageUpdate } from '../types';
import { buildInfoPagePayload, infoPageTextValues } from '../utils/infoPagePayload';

const getInfoPage = vi.fn();
const updateInfoPage = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    getInfoPage: (...a: unknown[]) => getInfoPage(...a) as unknown,
    updateInfoPage: (...a: unknown[]) => updateInfoPage(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ScreeningInfoPageForm } from './ScreeningInfoPageForm';

const SAVED: ScreeningInfoPage = {
  is_configured: true,
  office_name: 'Old Clinic',
  address_line1: '1 Main St',
  address_line2: null,
  city: 'Anytown',
  state: 'CA',
  zip_code: '90210',
  phone: '555-0100',
  email: null,
  hours: null,
  scheduling_instructions: null,
  preparation_instructions: 'Bring ID.',
  general_information: null,
  faq_entries: [{ question: 'Do I fast?', answer: 'Yes.' }],
  updated_at: '2026-12-01T00:00:00Z',
  documents: [],
  documents_folder_id: null,
};

const renderForm = () =>
  render(
    <MemoryRouter>
      <ScreeningInfoPageForm />
    </MemoryRouter>
  );

const sentPayload = (): ScreeningInfoPageUpdate => updateInfoPage.mock.calls[0]?.[0] as ScreeningInfoPageUpdate;

describe('buildInfoPagePayload', () => {
  it('sends every field, a blank one as null, and drops empty FAQ rows', () => {
    const values = { ...infoPageTextValues(SAVED), phone: '  ', office_name: ' New Clinic ' };
    const payload = buildInfoPagePayload(values, [
      { question: ' Q ', answer: ' A ' },
      { question: '', answer: '' },
    ]);

    expect(payload.office_name).toBe('New Clinic');
    expect(payload.phone).toBeNull();
    expect(payload.general_information).toBeNull();
    expect(Object.keys(payload)).toHaveLength(13);
    expect(payload.faq_entries).toEqual([{ question: 'Q', answer: 'A' }]);
  });
});

describe('ScreeningInfoPageForm', () => {
  beforeEach(() => {
    getInfoPage.mockReset();
    updateInfoPage.mockReset();
    getInfoPage.mockResolvedValue(SAVED);
    updateInfoPage.mockImplementation((payload: ScreeningInfoPageUpdate) => Promise.resolve({ ...SAVED, ...payload }));
  });

  it('loads the saved page into the form', async () => {
    renderForm();

    expect(await screen.findByLabelText('Office name')).toHaveValue('Old Clinic');
    expect(screen.getByLabelText('Phone')).toHaveValue('555-0100');
    expect(screen.getByLabelText('Question 1')).toHaveValue('Do I fast?');
  });

  it('sends a cleared field as null so the clear is saved', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.clear(await screen.findByLabelText('Phone'));
    await user.clear(screen.getByLabelText('Office name'));
    await user.type(screen.getByLabelText('Office name'), 'Northside Health');
    await user.click(screen.getByRole('button', { name: 'Save page' }));

    expect(updateInfoPage).toHaveBeenCalledTimes(1);
    const payload = sentPayload();
    expect(payload.phone).toBeNull();
    expect(payload.office_name).toBe('Northside Health');
    expect(payload.preparation_instructions).toBe('Bring ID.');
    expect(payload.faq_entries).toEqual([{ question: 'Do I fast?', answer: 'Yes.' }]);
  });

  it('adds and removes FAQ entries', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(await screen.findByRole('button', { name: 'Add question' }));
    await user.type(screen.getByLabelText('Question 2'), 'Can I reschedule?');
    const secondAnswer = screen.getAllByLabelText('Answer')[1];
    expect(secondAnswer).toBeDefined();
    await user.type(secondAnswer as HTMLElement, 'Call the clinic.');
    await user.click(screen.getByRole('button', { name: 'Remove question 1' }));
    await user.click(screen.getByRole('button', { name: 'Save page' }));

    expect(sentPayload().faq_entries).toEqual([{ question: 'Can I reschedule?', answer: 'Call the clinic.' }]);
  });

  it('refuses a question without an answer before sending anything', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(await screen.findByRole('button', { name: 'Add question' }));
    await user.type(screen.getByLabelText('Question 2'), 'Unanswered?');
    await user.click(screen.getByRole('button', { name: 'Save page' }));

    expect(updateInfoPage).not.toHaveBeenCalled();
    const faq = screen.getByRole('region', { name: 'Frequently asked questions' });
    expect(within(faq).getByRole('alert')).toHaveTextContent('Question 2 needs both a question and an answer.');
  });

  it('puts a refused field back on the field the server named', async () => {
    const user = userEvent.setup();
    updateInfoPage.mockRejectedValueOnce({
      isAxiosError: true,
      response: {
        status: 422,
        data: { detail: [{ loc: ['body', 'email'], msg: 'Value error, Enter a valid email address for the office' }] },
      },
    });
    renderForm();

    await user.type(await screen.findByLabelText('Email'), 'nope');
    await user.click(screen.getByRole('button', { name: 'Save page' }));

    expect(await screen.findByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
  });
});
