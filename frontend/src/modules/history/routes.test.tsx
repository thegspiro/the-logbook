import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Suspense, type ReactNode } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { expect, it, vi } from 'vitest';
import { getHistoryRoutes } from './routes';

const rosterModule = vi.hoisted(() => {
  let load!: () => void;
  const ready = new Promise<void>((resolve) => {
    load = resolve;
  });
  return { load, ready };
});

vi.mock('./pages/HistoryPeoplePage', async () => {
  await rosterModule.ready;
  return { default: () => <h1>Past Members</h1> };
});

vi.mock('../../components/ProtectedRoute', () => ({
  ProtectedRoute: ({ children }: { children: ReactNode }) => children,
}));

it('shows Past Members loading instead of keeping Short Links on screen', async () => {
  const user = userEvent.setup();
  render(
    <MemoryRouter initialEntries={['/links']}>
      <Link to="/history/people">Past Members</Link>
      <Suspense fallback={<p>Loading application</p>}>
        <Routes>
          <Route path="/links" element={<h1>Short Links</h1>} />
          {getHistoryRoutes()}
        </Routes>
      </Suspense>
    </MemoryRouter>
  );

  expect(screen.getByRole('heading', { name: 'Short Links' })).toBeVisible();
  await user.click(screen.getByRole('link', { name: 'Past Members' }));

  expect(await screen.findByText('Loading past members…')).toBeVisible();
  expect(screen.queryByRole('heading', { name: 'Short Links' })).not.toBeInTheDocument();

  await act(async () => rosterModule.load());
  expect(await screen.findByRole('heading', { name: 'Past Members' })).toBeVisible();
});
