/**
 * The skills testing list screens against the real store, with the service
 * rejecting.
 *
 * A failed list load used to set only the store's general `error`, which no
 * list screen reads, so each one fell through to its empty state: the review
 * queue said "Nothing waiting on you", My Results said the member had never
 * taken a test, and the template library offered to start from scratch. An
 * outage read as a clear queue. These render the real store so the path from
 * the rejected request to what the officer sees is the one under test.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithRouter } from '../test/utils';

const getTests = vi.fn();
const getTemplates = vi.fn();
const getSummary = vi.fn();

vi.mock('../services/api', async () => {
  const actual = await vi.importActual<typeof import('../services/api')>('../services/api');
  return {
    ...actual,
    skillsTestingService: {
      ...actual.skillsTestingService,
      getTests: (...args: unknown[]) => getTests(...args) as unknown,
      getTemplates: (...args: unknown[]) => getTemplates(...args) as unknown,
      getSummary: (...args: unknown[]) => getSummary(...args) as unknown,
    },
  };
});

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import SkillsTestingTestRecordsTab from './SkillsTestingTestRecordsTab';
import SkillsTestingTemplatesTab from './SkillsTestingTemplatesTab';
import { SkillsTestingPage } from './SkillsTestingPage';
import { useSkillsTestingStore } from '../stores/skillsTestingStore';
import { useAuthStore } from '../stores/authStore';
import type { CurrentUser } from '../types/auth';

const officer: CurrentUser = {
  id: 'officer-1',
  username: 'officer',
  email: 'officer@example.test',
  organization_id: 'org-1',
  timezone: 'UTC',
  roles: [],
  positions: [],
  rank: null,
  membership_type: null,
  permissions: ['training.manage'],
  is_active: true,
  email_verified: true,
  mfa_enabled: false,
  password_expired: false,
  must_change_password: false,
};

const template = {
  id: 'tpl-1',
  name: 'SCBA Donning',
  status: 'published' as const,
  visibility: 'all_members' as const,
  version: 1,
  section_count: 1,
  criteria_count: 2,
  created_at: '2026-08-01T00:00:00Z',
  updated_at: '2026-08-01T00:00:00Z',
};

const pendingRow = {
  id: 'test-9',
  template_id: 'tpl-1',
  template_name: 'SCBA Donning',
  candidate_id: 'user-1',
  candidate_name: 'Pat Member',
  examiner_id: 'user-2',
  examiner_name: 'Sam Examiner',
  status: 'completed' as const,
  result: 'pass' as const,
  is_practice: false,
  pending_validation: true,
  created_at: '2026-08-01T00:00:00Z',
};

describe('skills testing list screens when a load fails', () => {
  beforeEach(() => {
    getTests.mockReset();
    getTemplates.mockReset();
    getSummary.mockReset();
    getTests.mockRejectedValue(new Error('The server is not answering'));
    getTemplates.mockResolvedValue([template]);
    getSummary.mockResolvedValue(null);
    useSkillsTestingStore.setState({
      tests: [],
      testsTotal: 0,
      testsLoading: false,
      testsError: null,
      templates: [],
      templatesLoading: false,
      templatesError: null,
      summary: null,
      error: null,
    });
    useAuthStore.setState({ user: officer });
  });

  describe('the Test Records review queue', () => {
    beforeEach(() => {
      window.history.pushState({}, '', '/training/admin?status=pending_validation');
    });

    it('says the queue could not be loaded instead of calling it empty', async () => {
      renderWithRouter(<SkillsTestingTestRecordsTab />);

      expect(await screen.findByRole('alert')).toHaveTextContent('The server is not answering');
      expect(screen.queryByText('Nothing waiting on you')).not.toBeInTheDocument();
      expect(screen.queryByText(/No skills tests have been recorded yet/)).not.toBeInTheDocument();
    });

    it('loads the queue again from Try again', async () => {
      const user = userEvent.setup();
      renderWithRouter(<SkillsTestingTestRecordsTab />);
      await screen.findByRole('alert');
      getTests.mockResolvedValue({ items: [pendingRow], total: 1 });

      await user.click(screen.getByRole('button', { name: 'Try again' }));

      expect(await screen.findByRole('group', { name: /Pat Member/ })).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });

  it("says a member's results could not be loaded instead of saying they have none", async () => {
    window.history.pushState({}, '', '/training/skills-testing');
    const user = userEvent.setup();
    renderWithRouter(<SkillsTestingPage />);

    await user.click(screen.getByRole('button', { name: /My Results/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The server is not answering');
    expect(screen.queryByText("You haven't taken any tests yet")).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('tells a member the available tests could not be loaded instead of saying there are none', async () => {
    window.history.pushState({}, '', '/training/skills-testing');
    getTemplates.mockRejectedValue(new Error('The server is not answering'));
    renderWithRouter(<SkillsTestingPage />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The server is not answering');
    expect(screen.queryByText('No tests are available yet')).not.toBeInTheDocument();
  });

  it('says the template library could not be loaded instead of offering an empty one', async () => {
    window.history.pushState({}, '', '/training/admin');
    getTemplates.mockRejectedValue(new Error('The server is not answering'));
    renderWithRouter(<SkillsTestingTemplatesTab />);

    expect(await screen.findByRole('alert')).toHaveTextContent('The server is not answering');
    expect(screen.queryByText('No templates found')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Browse the sheet library' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
