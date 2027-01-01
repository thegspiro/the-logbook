import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const mockListPeople = vi.fn();
const mockListArticles = vi.fn();
const mockQueue = vi.fn();

vi.mock('../services/api', () => ({
  historyService: {
    listPeople: (...args: unknown[]) => mockListPeople(...args) as unknown,
    listPositionChanges: vi.fn(() => Promise.resolve([])),
    clearanceQueue: (...args: unknown[]) => mockQueue(...args) as unknown,
  },
  historyArticleService: { listArticles: (...args: unknown[]) => mockListArticles(...args) as unknown },
  historyTimelineService: { today: vi.fn(() => Promise.resolve([])) },
}));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: () => ({ checkPermission: (permission: string) => permission === 'history.manage' }),
}));

import HistoryHomePage from './HistoryHomePage';

const renderPage = () =>
  render(
    <MemoryRouter>
      <HistoryHomePage />
    </MemoryRouter>
  );

describe('HistoryHomePage', () => {
  beforeEach(() => {
    mockListPeople.mockReset();
    mockListPeople.mockResolvedValue({ items: [], total: 0 });
    mockListArticles.mockReset();
    mockListArticles.mockResolvedValue({ items: [], total: 0 });
    mockQueue.mockReset();
    mockQueue.mockResolvedValue([]);
  });

  it('asks the server for published records, so drafts cannot crowd them out', async () => {
    renderPage();
    expect(await screen.findByText('Nothing has been published yet.')).toBeInTheDocument();
    expect(mockListPeople).toHaveBeenCalledWith({ published: true, limit: 8 });
    expect(mockListArticles).toHaveBeenCalledWith({ published: true, limit: 5 });
  });

  it('does not say nothing is published when the archive did not load', async () => {
    mockListPeople.mockRejectedValue(new Error('The server is down'));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('The server is down');
    expect(screen.queryByText('Nothing has been published yet.')).not.toBeInTheDocument();
  });
});
