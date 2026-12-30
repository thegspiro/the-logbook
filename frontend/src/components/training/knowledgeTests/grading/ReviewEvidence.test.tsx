import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { KnowledgeEvidenceFile } from '@/types/knowledgeTest';
import { STATION_DEVICE_KEY } from '@/utils/stationDevice';
import { NO_FILES_AT_STATIONS } from '@/utils/stationFiles';
import { ReviewEvidence } from './ReviewEvidence';

const files = [{ id: 'f1', file_name: 'knot.jpg', content_type: 'image/jpeg' } as KnowledgeEvidenceFile];

describe('ReviewEvidence', () => {
  afterEach(() => localStorage.removeItem(STATION_DEVICE_KEY));

  it('shows the picture and a download link', () => {
    render(<ReviewEvidence attemptId="a1" files={files} />);

    expect(screen.getByRole('img', { name: 'Evidence: knot.jpg' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Download knot.jpg' })).toBeInTheDocument();
  });

  it('names the file but opens nothing at a shared station', () => {
    localStorage.setItem(STATION_DEVICE_KEY, '1');

    render(<ReviewEvidence attemptId="a1" files={files} />);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText(`knot.jpg. ${NO_FILES_AT_STATIONS}`)).toBeInTheDocument();
  });
});
