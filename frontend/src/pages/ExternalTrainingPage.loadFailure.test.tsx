/**
 * App review B18 pass 8: the provider list showed a failed load as "No
 * Integrations Yet", and the mappings dialog showed the previous provider's
 * rows while the next one loaded, or for good when that load failed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter, nth } from '../test/utils';
import ExternalTrainingPage from './ExternalTrainingPage';

const getProviders = vi.fn();
const getCategoryMappings = vi.fn();
const getUserMappings = vi.fn();
const getCourseMappings = vi.fn();
const updateCategoryMapping = vi.fn();

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../services/api', () => ({
  externalTrainingService: {
    getProviders: (...a: unknown[]) => getProviders(...a) as unknown,
    getImportBatches: () => Promise.resolve([]),
    getImportedRecords: () => Promise.resolve([]),
    getCategoryMappings: (...a: unknown[]) => getCategoryMappings(...a) as unknown,
    getUserMappings: (...a: unknown[]) => getUserMappings(...a) as unknown,
    getCourseMappings: (...a: unknown[]) => getCourseMappings(...a) as unknown,
    updateCategoryMapping: (...a: unknown[]) => updateCategoryMapping(...a) as unknown,
  },
  trainingService: {
    getCategories: () => Promise.resolve([]),
    getCourses: () => Promise.resolve([]),
  },
  userService: {
    getUsers: () => Promise.resolve([]),
  },
}));

const provider = (id: string, name: string) => ({
  id,
  organization_id: 'org-1',
  name,
  provider_type: 'vector_solutions',
  is_active: true,
  auto_sync_enabled: false,
  sync_interval_hours: 24,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
});

const categoryMapping = (providerId: string, name: string) => ({
  id: `map-${providerId}`,
  provider_id: providerId,
  organization_id: 'org-1',
  external_category_id: `EXT-${providerId}`,
  external_category_name: name,
  is_mapped: false,
  auto_mapped: false,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
});

const deferred = <T,>() => {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('ExternalTrainingPage — the provider list fails to load', () => {
  beforeEach(() => {
    getProviders.mockReset();
    getProviders.mockRejectedValue(new Error('Server error'));
  });

  it('says the providers could not be loaded instead of that there are none', async () => {
    renderWithRouter(<ExternalTrainingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    expect(screen.queryByText('No Integrations Yet')).not.toBeInTheDocument();
  });

  it('loads the providers again on Try again', async () => {
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);
    await screen.findByRole('alert');

    getProviders.mockReset();
    getProviders.mockResolvedValue([provider('prov-a', 'Vector Solutions')]);
    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByRole('heading', { name: 'Vector Solutions' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('ExternalTrainingPage — the mappings dialog between providers', () => {
  beforeEach(() => {
    getProviders.mockReset();
    getProviders.mockResolvedValue([provider('prov-a', 'Vector Solutions'), provider('prov-b', 'Target Solutions')]);
    getCategoryMappings.mockReset();
    getUserMappings.mockReset();
    getUserMappings.mockResolvedValue([]);
    getCourseMappings.mockReset();
    getCourseMappings.mockResolvedValue([]);
    updateCategoryMapping.mockReset();
  });

  const openFor = async (user: ReturnType<typeof userEvent.setup>, index: number) => {
    const buttons = await screen.findAllByRole('button', { name: /^Mappings$/ });
    await user.click(nth(buttons, index));
    return screen.findByRole('dialog');
  };

  it("does not show the previous provider's rows while the next one loads", async () => {
    const pendingB = deferred<unknown>();
    getCategoryMappings.mockImplementation((id: string) =>
      id === 'prov-a' ? Promise.resolve([categoryMapping('prov-a', 'Hazmat Awareness')]) : pendingB.promise
    );
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);

    const first = await openFor(user, 0);
    expect(await within(first).findByText('Hazmat Awareness')).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Close' }));

    const second = await openFor(user, 1);
    expect(within(second).getByRole('heading', { name: 'Mappings - Target Solutions' })).toBeInTheDocument();
    expect(within(second).queryByText('Hazmat Awareness')).not.toBeInTheDocument();
    // The tab counts are the previous provider's too, until they are cleared.
    expect(within(second).getByRole('tab', { name: /Categories/ })).not.toHaveTextContent('1 unmapped');
  });

  it("says the mappings could not be loaded rather than keeping the previous provider's", async () => {
    getCategoryMappings.mockImplementation((id: string) =>
      id === 'prov-a'
        ? Promise.resolve([categoryMapping('prov-a', 'Hazmat Awareness')])
        : Promise.reject(new Error('Server error'))
    );
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);

    const first = await openFor(user, 0);
    await within(first).findByText('Hazmat Awareness');
    await user.click(within(first).getByRole('button', { name: 'Close' }));

    const second = await openFor(user, 1);
    expect(await within(second).findByRole('alert')).toHaveTextContent(/could not be loaded/i);
    expect(within(second).queryByText('Hazmat Awareness')).not.toBeInTheDocument();
    expect(within(second).queryByText(/No category mappings yet/)).not.toBeInTheDocument();
  });

  it("keeps the open provider's rows when the previous provider's answer lands last", async () => {
    const pendingA = deferred<unknown>();
    getCategoryMappings.mockImplementation((id: string) =>
      id === 'prov-a' ? pendingA.promise : Promise.resolve([categoryMapping('prov-b', 'Pump Operations')])
    );
    const user = userEvent.setup();
    renderWithRouter(<ExternalTrainingPage />);

    const first = await openFor(user, 0);
    await user.click(within(first).getByRole('button', { name: 'Close' }));
    const second = await openFor(user, 1);
    expect(await within(second).findByText('Pump Operations')).toBeInTheDocument();

    pendingA.resolve([categoryMapping('prov-a', 'Hazmat Awareness')]);
    await pendingA.promise;
    await new Promise((r) => setTimeout(r, 0));

    expect(within(second).queryByText('Hazmat Awareness')).not.toBeInTheDocument();
    expect(within(second).getByText('Pump Operations')).toBeInTheDocument();
  });
});
