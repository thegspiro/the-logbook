import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithRouter } from '../../test/utils';
import { SkillsOfflineBanner } from './SkillsOfflineBanner';

describe('SkillsOfflineBanner', () => {
  it("ends the server's reason as a sentence before going on", () => {
    // The backend's refusals carry no full stop ("Cannot update a voided
    // test"), and the banner continues with a sentence of its own.
    renderWithRouter(
      <SkillsOfflineBanner
        online
        testId="t1"
        state={{ testId: 't1', queued: true, completionQueued: true, failed: 'Cannot update a voided test' }}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The server did not accept this evaluation: Cannot update a voided test. The scoring is still saved on this device.'
    );
  });

  it('does not double a full stop the reason already has', () => {
    renderWithRouter(
      <SkillsOfflineBanner
        online
        testId="t1"
        state={{ testId: 't1', queued: true, completionQueued: false, failed: 'The attempt limit was reached.' }}
      />
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The server did not accept this evaluation: The attempt limit was reached. The scoring is still saved on this device.'
    );
  });
});
