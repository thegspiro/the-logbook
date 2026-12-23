/** A dropped connection told the reader the apparatus may have been deleted. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

const store = vi.hoisted(() => ({
  currentApparatus: null,
  types: [],
  statuses: [],
  isLoading: false,
  error: '',
  fetchApparatus: vi.fn(),
  fetchTypes: vi.fn(),
  fetchStatuses: vi.fn(),
  clearError: vi.fn(),
}));
vi.mock('../store/apparatusStore', () => ({ useApparatusStore: () => store }));
vi.mock('../hooks/useApparatusNfpaSettings', () => ({ useApparatusNfpaSettings: () => ({ enabled: false }) }));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));

import { ApparatusDetailPage } from './ApparatusDetailPage';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/apparatus/ap-1']}>
      <Routes>
        <Route path="/apparatus/:id" element={<ApparatusDetailPage />} />
      </Routes>
    </MemoryRouter>
  );

describe('ApparatusDetailPage that did not load', () => {
  beforeEach(() => {
    store.fetchApparatus.mockReset();
  });

  it('shows the failure and tries again', async () => {
    store.error = 'Network Error';
    renderPage();
    expect(screen.getByRole('heading', { name: 'Apparatus Not Loaded' })).toBeInTheDocument();
    expect(screen.getByText('Network Error')).toBeInTheDocument();
    store.fetchApparatus.mockReset();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try Again' }));
    expect(store.fetchApparatus).toHaveBeenCalledWith('ap-1');
  });

  it('still says a missing apparatus was not found', () => {
    store.error = 'Apparatus not found';
    renderPage();
    expect(screen.getByRole('heading', { name: 'Apparatus Not Found' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try Again' })).not.toBeInTheDocument();
  });
});
