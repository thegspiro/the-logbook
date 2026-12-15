/**
 * Start from a standard (owner decision 2026-12-14): a department picks the
 * NFPA 1582 components it uses and which of them are required for duty.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ScreeningStandard } from '../types';
import { renderWithRouter } from '../../../test/utils';

const listStandards = vi.fn();
const adoptStandard = vi.fn();

vi.mock('../services/api', () => ({
  medicalScreeningService: {
    listStandards: (...a: unknown[]) => listStandards(...a) as unknown,
    adoptStandard: (...a: unknown[]) => adoptStandard(...a) as unknown,
  },
}));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { AdoptStandardDialog } from './AdoptStandardDialog';

const STANDARD: ScreeningStandard = {
  key: 'nfpa_1582',
  name: 'NFPA 1582 annual medical evaluation',
  reference: 'NFPA 1582',
  note: 'Check against your edition.',
  components: [
    {
      key: 'nfpa1582.physical_exam',
      name: 'Physical examination',
      screening_type: 'physical_exam',
      description: '',
      frequency_months: 12,
      adopted_requirement_id: null,
    },
    {
      key: 'nfpa1582.hearing',
      name: 'Hearing (audiometry)',
      screening_type: 'vision_hearing',
      description: '',
      frequency_months: 12,
      adopted_requirement_id: null,
    },
    {
      key: 'nfpa1582.ecg',
      name: 'Electrocardiogram (ECG)',
      screening_type: 'physical_exam',
      description: '',
      frequency_months: 12,
      adopted_requirement_id: 'req-ecg',
    },
  ],
};

describe('AdoptStandardDialog', () => {
  beforeEach(() => {
    listStandards.mockReset();
    adoptStandard.mockReset();
    listStandards.mockResolvedValue([STANDARD]);
    adoptStandard.mockResolvedValue({ created: [], skipped: [] });
  });

  it('shows a component already added as checked and unavailable', async () => {
    renderWithRouter(<AdoptStandardDialog onAdopted={vi.fn()} onClose={vi.fn()} />);

    const ecg = await screen.findByRole('checkbox', { name: /^Electrocardiogram/ });
    expect(ecg).toBeChecked();
    expect(ecg).toBeDisabled();
    expect(screen.getByText(/already added/)).toBeInTheDocument();
  });

  it('adopts the chosen components with their duty choice', async () => {
    const user = userEvent.setup();
    const onAdopted = vi.fn();
    const onClose = vi.fn();
    renderWithRouter(<AdoptStandardDialog onAdopted={onAdopted} onClose={onClose} />);

    await user.click(await screen.findByRole('checkbox', { name: /^Physical examination/ }));
    await user.click(screen.getByRole('checkbox', { name: /^Hearing/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Required for duty: Physical examination' }));
    await user.click(screen.getByRole('button', { name: 'Add 2 requirements' }));

    expect(adoptStandard).toHaveBeenCalledWith('nfpa_1582', {
      components: [
        { key: 'nfpa1582.physical_exam', required_for_duty: true },
        { key: 'nfpa1582.hearing', required_for_duty: false },
      ],
    });
    expect(onAdopted).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('offers no add until a component is chosen', async () => {
    renderWithRouter(<AdoptStandardDialog onAdopted={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByRole('button', { name: 'Add 0 requirements' })).toBeDisabled();
  });

  it('reports a failure to load the standards', async () => {
    listStandards.mockRejectedValue(new Error('Network down'));
    renderWithRouter(<AdoptStandardDialog onAdopted={vi.fn()} onClose={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Network down');
  });
});
