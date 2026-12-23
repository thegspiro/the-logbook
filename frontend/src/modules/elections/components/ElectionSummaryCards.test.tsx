import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { ElectionListItem } from '../../../types/election';
import { ElectionSummaryCards } from './ElectionSummaryCards';

const row = (id: string, status: string) =>
  ({ id, title: id, status, end_date: '2099-01-01T00:00:00Z', total_votes: 0 }) as unknown as ElectionListItem;

describe('ElectionSummaryCards', () => {
  // The Active filter below the cards lists nominating elections too, so the
  // count beside it left out rows the filter showed.
  it('counts an election taking nominations as active', () => {
    render(<ElectionSummaryCards elections={[row('a', 'open'), row('b', 'nominations'), row('c', 'draft')]} />);
    expect(screen.getByText('2')).toBeInTheDocument();
  });
});
