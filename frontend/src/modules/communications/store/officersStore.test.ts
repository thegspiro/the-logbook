/**
 * App review MSG2-31: two officer saves in flight at once could answer out of
 * order. The older answer — the directory as it stood before the newer write —
 * replaced the newer one, and whichever finished first cleared the saving
 * state while the other was still writing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DepartmentOfficer, OfficerDirectory } from '../types';

const { mockGetOfficers, mockSetOfficer, mockClearOfficer } = vi.hoisted(() => ({
  mockGetOfficers: vi.fn(),
  mockSetOfficer: vi.fn(),
  mockClearOfficer: vi.fn(),
}));

vi.mock('../../../services/api', () => ({
  officersService: {
    getOfficers: (...args: unknown[]) => mockGetOfficers(...args) as unknown,
    setOfficer: (...args: unknown[]) => mockSetOfficer(...args) as unknown,
    clearOfficer: (...args: unknown[]) => mockClearOfficer(...args) as unknown,
  },
}));

import { useOfficersStore } from './officersStore';

const office = (name: string, userId: string | null): DepartmentOfficer => ({
  office_key: 'president',
  label: 'President',
  category: 'administrative',
  default_title: 'President',
  position_slugs: ['president'],
  user_id: userId,
  name,
  title: 'President',
  email: '',
  phone: '',
  source: userId ? 'assigned' : 'unset',
  auto_candidates: [],
});

const directory = (name: string, userId: string | null): OfficerDirectory => ({
  offices: [office(name, userId)],
  variables: [],
});

const deferred = () => {
  let resolve: (value: OfficerDirectory) => void = () => undefined;
  const promise = new Promise<OfficerDirectory>((r) => {
    resolve = r;
  });
  return { promise, resolve };
};

describe('officersStore overlapping saves (MSG2-31)', () => {
  beforeEach(() => {
    mockGetOfficers.mockReset();
    mockSetOfficer.mockReset();
    mockClearOfficer.mockReset();
    useOfficersStore.setState({
      offices: [office('', null)],
      variables: [],
      isLoading: false,
      savingOfficeKey: null,
      error: null,
      hasLoaded: true,
    });
  });

  it('keeps the newer assignment when the older save answers last', async () => {
    const first = deferred();
    const second = deferred();
    mockSetOfficer.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { setOfficer } = useOfficersStore.getState();

    const a = setOfficer('president', { user_id: 'u1' });
    const b = setOfficer('president', { user_id: 'u2' });
    second.resolve(directory('Bea Second', 'u2'));
    await b;
    first.resolve(directory('Al First', 'u1'));
    await a;

    expect(useOfficersStore.getState().offices[0]?.name).toBe('Bea Second');
    expect(useOfficersStore.getState().savingOfficeKey).toBeNull();
  });

  it('stays saving until the latest write answers', async () => {
    const first = deferred();
    const second = deferred();
    mockSetOfficer.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { setOfficer } = useOfficersStore.getState();

    const a = setOfficer('president', { user_id: 'u1' });
    const b = setOfficer('president', { user_id: 'u2' });
    first.resolve(directory('Al First', 'u1'));
    await a;

    expect(useOfficersStore.getState().savingOfficeKey).toBe('president');

    second.resolve(directory('Bea Second', 'u2'));
    await b;

    expect(useOfficersStore.getState().offices[0]?.name).toBe('Bea Second');
    expect(useOfficersStore.getState().savingOfficeKey).toBeNull();
  });
});
