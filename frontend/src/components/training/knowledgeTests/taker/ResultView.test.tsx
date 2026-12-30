import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { KnowledgeAttempt } from '@/types/knowledgeTest';
import { STATION_DEVICE_KEY } from '@/utils/stationDevice';
import { ResultView } from './ResultView';

const attempt = {
  id: 'a1',
  status: 'submitted',
  passed: true,
  score: 100,
  passing_score: 80,
  review: null,
} as KnowledgeAttempt;

describe('ResultView without the answers', () => {
  afterEach(() => localStorage.removeItem(STATION_DEVICE_KEY));

  it('says the test does not show them', () => {
    render(<ResultView attempt={attempt} />);

    expect(screen.getByText('This test does not show the answers after submission.')).toBeInTheDocument();
  });

  it('says a shared station never shows them', () => {
    localStorage.setItem(STATION_DEVICE_KEY, '1');

    render(<ResultView attempt={attempt} />);

    expect(screen.getByText(/^Answers are not shown at a shared station\./)).toBeInTheDocument();
  });
});
