import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mockMine = vi.fn();
const mockUpdate = vi.fn();
const toastError = vi.fn();

vi.mock('../services/api', () => ({
  minutesService: {
    getMyActionItems: (...a: unknown[]) => mockMine(...a) as unknown,
    updateActionItem: (...a: unknown[]) => mockUpdate(...a) as unknown,
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { error: (...a: unknown[]) => toastError(...a) as unknown, success: vi.fn() },
}));

import { MyActionItemsPanel } from './MyActionItemsPanel';
import { renderWithRouter } from '../../../test/utils';

const pending = {
  id: 'i1',
  minutes_id: 'm1',
  minutes_title: 'October business meeting',
  meeting_date: '2026-10-01T23:00:00Z',
  minutes_status: 'approved',
  description: 'Order hose',
  due_date: '2026-11-01T00:00:00Z',
  priority: 'high',
  status: 'pending',
};
const started = { ...pending, id: 'i2', description: 'Paint the bay', status: 'in_progress', due_date: undefined };

describe('MyActionItemsPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMine.mockReset();
    mockUpdate.mockReset();
    mockMine.mockResolvedValue([pending, started]);
    mockUpdate.mockResolvedValue({});
  });

  it('lists the member’s items with their meeting and due date', async () => {
    renderWithRouter(<MyActionItemsPanel />);

    expect(await screen.findByRole('heading', { name: 'Assigned to me (2)' })).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'October business meeting' });
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/minutes/m1');
    expect(screen.getByText(/due Nov 1, 2026 · Pending/)).toBeInTheDocument();
  });

  it('does not name minutes the member may not read', async () => {
    mockMine.mockResolvedValue([{ ...pending, minutes_status: 'draft', minutes_title: null, meeting_date: null }]);
    renderWithRouter(<MyActionItemsPanel />);

    expect(await screen.findByText(/From minutes you cannot open/)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  // Members cannot open minutes that are not approved, so no link to them.
  it('names draft minutes an item was carried into, without a link', async () => {
    mockMine.mockResolvedValue([{ ...pending, minutes_status: 'draft' }]);
    renderWithRouter(<MyActionItemsPanel />);

    expect(await screen.findByText(/Carried to October business meeting/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'October business meeting' })).not.toBeInTheDocument();
  });

  it('renders nothing for a member with no items', async () => {
    mockMine.mockResolvedValue([]);
    const { container } = renderWithRouter(<MyActionItemsPanel />);
    await waitFor(() => expect(mockMine).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing if the list cannot be loaded', async () => {
    mockMine.mockRejectedValue(new Error('403'));
    const { container } = renderWithRouter(<MyActionItemsPanel />);
    await waitFor(() => expect(mockMine).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it('starts only a pending item, and sends only the status', async () => {
    const user = userEvent.setup();
    renderWithRouter(<MyActionItemsPanel />);

    const starts = await screen.findAllByRole('button', { name: 'Start' });
    expect(starts).toHaveLength(1);
    await user.click(starts[0] as HTMLElement);

    expect(mockUpdate).toHaveBeenCalledWith('m1', 'i1', { status: 'in_progress' });
  });

  it('marks an item done and reloads the list', async () => {
    mockMine.mockResolvedValueOnce([pending]).mockResolvedValueOnce([]);
    const user = userEvent.setup();
    const { container } = renderWithRouter(<MyActionItemsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Mark done' }));

    expect(mockUpdate).toHaveBeenCalledWith('m1', 'i1', { status: 'completed' });
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  // MM9-6: a failed reload after a successful update emptied the list, so the
  // member's other open items vanished as if nothing were assigned to them.
  it('keeps the other items, and drops the finished one, when the reload after an update fails', async () => {
    mockMine.mockReset();
    mockMine.mockResolvedValueOnce([pending, started]).mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<MyActionItemsPanel />);

    await user.click((await screen.findAllByRole('button', { name: 'Mark done' }))[0] as HTMLElement);

    expect(mockUpdate).toHaveBeenCalledWith('m1', 'i1', { status: 'completed' });
    expect(await screen.findByRole('heading', { name: 'Assigned to me (1)' })).toBeInTheDocument();
    expect(screen.getByText('Paint the bay')).toBeInTheDocument();
    expect(screen.queryByText('Order hose')).not.toBeInTheDocument();
    expect(toastError).not.toHaveBeenCalled();
  });

  it('shows a started item as in progress when the reload after starting it fails', async () => {
    mockMine.mockReset();
    mockMine.mockResolvedValueOnce([pending]).mockRejectedValueOnce(new Error('offline'));
    const user = userEvent.setup();
    renderWithRouter(<MyActionItemsPanel />);

    await user.click(await screen.findByRole('button', { name: 'Start' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument());
    expect(screen.getByText(/· In progress/)).toBeInTheDocument();
  });

  it('reports a failed update and keeps the item', async () => {
    mockUpdate.mockRejectedValue(new Error('nope'));
    const user = userEvent.setup();
    renderWithRouter(<MyActionItemsPanel />);

    await user.click((await screen.findAllByRole('button', { name: 'Mark done' }))[0] as HTMLElement);

    expect(toastError).toHaveBeenCalled();
    expect(screen.getByText('Order hose')).toBeInTheDocument();
  });
});
