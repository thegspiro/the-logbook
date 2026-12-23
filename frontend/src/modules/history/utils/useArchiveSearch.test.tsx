import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { SearchOutcome } from '../components/SearchOutcome';
import { useArchiveSearch } from './useArchiveSearch';

const search = vi.fn<(term: string) => Promise<string[]>>();

const Picker = ({ chosen = [] }: { chosen?: string[] }) => {
  const [query, setQuery] = useState('');
  const { results, status } = useArchiveSearch(query, search);
  const offered = results.filter((name) => !chosen.includes(name));
  return (
    <>
      <input aria-label="Find" value={query} onChange={(e) => setQuery(e.target.value)} />
      <SearchOutcome status={status} found={results.length} offered={offered.length} />
      {offered.map((name) => (
        <p key={name}>{name}</p>
      ))}
    </>
  );
};

describe('useArchiveSearch with SearchOutcome', () => {
  beforeEach(() => {
    search.mockReset();
  });

  it('tells a failed search from one that found nothing', async () => {
    search.mockRejectedValueOnce(new Error('down'));
    search.mockResolvedValue([]);
    render(<Picker />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Find' }), 'Doyle');
    expect(await screen.findByRole('alert')).toHaveTextContent('The search did not work.');
    await userEvent.type(screen.getByRole('textbox', { name: 'Find' }), ' R');
    expect(await screen.findByText('Nothing in the archive matches.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('says when everything that matches is chosen already', async () => {
    search.mockResolvedValue(['Robert Doyle']);
    render(<Picker chosen={['Robert Doyle']} />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Find' }), 'Doyle');
    expect(await screen.findByText('Everything that matches is already chosen.')).toBeInTheDocument();
  });

  it('does not search on one letter', async () => {
    render(<Picker />);
    await userEvent.type(screen.getByRole('textbox', { name: 'Find' }), 'D');
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(search).not.toHaveBeenCalled();
  });
});
