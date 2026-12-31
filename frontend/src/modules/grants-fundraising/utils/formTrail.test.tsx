import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { formTrail } from './formTrail';

describe('formTrail', () => {
  it('runs the form leave guard from the list crumb and offers no link around it', async () => {
    const leave = vi.fn();
    render(
      <MemoryRouter>
        <AdminPageHeader title="Record Donation" breadcrumbs={formTrail('Donations', leave)} />
      </MemoryRouter>
    );

    expect(screen.queryByRole('link', { name: 'Grants & Fundraising' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Back to Donations' }));
    expect(leave).toHaveBeenCalledTimes(1);
  });
});
