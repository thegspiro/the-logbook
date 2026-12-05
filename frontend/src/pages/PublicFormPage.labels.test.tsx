/**
 * App review B13 pass 8: every visible label on the public form names a
 * control that exists. The multi-select and time questions pointed theirs at
 * an id nothing carried.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router';
import type { PublicFormDef } from '../services/api';

const mockGetForm = vi.fn();
vi.mock('../services/api', () => ({
  publicFormsService: {
    getForm: (...a: unknown[]) => mockGetForm(...a) as unknown,
    submitForm: vi.fn(),
  },
}));
vi.mock('../hooks/useCaptcha', () => ({
  useCaptcha: () => ({
    required: false,
    ready: true,
    error: null,
    containerRef: { current: null },
    getToken: vi.fn(),
    reset: vi.fn(),
  }),
}));

import PublicFormPage from './PublicFormPage';

const field = (id: string, label: string, field_type: string) => ({
  id,
  label,
  field_type,
  required: false,
  sort_order: 0,
  width: 'full',
  options: [
    { value: 'a', label: 'Alpha' },
    { value: 'b', label: 'Bravo' },
  ],
});

const form: PublicFormDef = {
  id: 'form-1',
  name: 'Volunteer Interest',
  category: 'administration',
  allow_multiple_submissions: true,
  require_authentication: false,
  fields: [
    field('f-multi', 'Areas of interest', 'multiselect'),
    field('f-time', 'Best time to call', 'time'),
    field('f-text', 'Name', 'text'),
  ],
};

describe('PublicFormPage labels', () => {
  beforeEach(() => {
    mockGetForm.mockReset();
    mockGetForm.mockResolvedValue(form);
  });

  it('points every label with a target at a control that exists', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/f/abc123']}>
        <Routes>
          <Route path="/f/:slug" element={<PublicFormPage />} />
        </Routes>
      </MemoryRouter>
    );
    await screen.findByRole('textbox', { name: 'Name' });

    const dangling = Array.from(container.querySelectorAll('label[for]'))
      .map((label) => label.getAttribute('for') ?? '')
      .filter((id) => !document.getElementById(id));

    expect(dangling).toEqual([]);
  });
});
