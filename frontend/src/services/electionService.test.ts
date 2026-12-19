import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock apiClient BEFORE importing the service
const mockGet = vi.fn();
const mockPost = vi.fn();
const mockPatch = vi.fn();
const mockDelete = vi.fn();

vi.mock('./apiClient', () => ({
  default: {
    get: (...args: unknown[]) => mockGet(...args) as unknown,
    post: (...args: unknown[]) => mockPost(...args) as unknown,
    patch: (...args: unknown[]) => mockPatch(...args) as unknown,
    delete: (...args: unknown[]) => mockDelete(...args) as unknown,
  },
}));

// Import service AFTER mocks
import { electionService } from './electionService';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('electionService', () => {
  // --- getElections ---
  describe('getElections', () => {
    it('should GET /elections with optional status filter', async () => {
      const elections = [{ id: 'el1', title: 'Board Election' }];
      mockGet.mockResolvedValueOnce({ data: elections });

      const result = await electionService.getElections('open');

      expect(mockGet).toHaveBeenCalledWith('/elections', { params: { status_filter: 'open' } });
      expect(result).toEqual(elections);
    });

    it('should GET /elections without filter', async () => {
      mockGet.mockResolvedValueOnce({ data: [] });

      const result = await electionService.getElections();

      expect(mockGet).toHaveBeenCalledWith('/elections', { params: { status_filter: undefined } });
      expect(result).toEqual([]);
    });
  });

  // --- getElection ---
  describe('getElection', () => {
    it('should GET /elections/:id', async () => {
      const election = { id: 'el1', title: 'Board Election', status: 'draft' };
      mockGet.mockResolvedValueOnce({ data: election });

      const result = await electionService.getElection('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1');
      expect(result).toEqual(election);
    });
  });

  // --- createElection ---
  describe('createElection', () => {
    it('should POST to /elections', async () => {
      const electionData = { title: 'New Election', election_type: 'officer' };
      const created = { id: 'el1', ...electionData };
      mockPost.mockResolvedValueOnce({ data: created });

      const result = await electionService.createElection(electionData as never);

      expect(mockPost).toHaveBeenCalledWith('/elections', electionData);
      expect(result).toEqual(created);
    });

    it('should propagate errors', async () => {
      mockPost.mockRejectedValueOnce(new Error('Permission denied'));

      await expect(electionService.createElection({} as never)).rejects.toThrow('Permission denied');
    });
  });

  // --- updateElection ---
  describe('updateElection', () => {
    it('should PATCH /elections/:id', async () => {
      const updateData = { title: 'Updated Title' };
      const updated = { id: 'el1', title: 'Updated Title' };
      mockPatch.mockResolvedValueOnce({ data: updated });

      const result = await electionService.updateElection('el1', updateData);

      expect(mockPatch).toHaveBeenCalledWith('/elections/el1', updateData);
      expect(result).toEqual(updated);
    });
  });

  // --- deleteElection ---
  describe('deleteElection', () => {
    it('should DELETE /elections/:id without reason for draft', async () => {
      const response = { message: 'Deleted' };
      mockDelete.mockResolvedValueOnce({ data: response });

      const result = await electionService.deleteElection('el1');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1', { data: undefined });
      expect(result).toEqual(response);
    });

    it('should DELETE /elections/:id with reason for non-draft', async () => {
      const response = { message: 'Deleted' };
      mockDelete.mockResolvedValueOnce({ data: response });

      const result = await electionService.deleteElection('el1', 'No longer needed');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1', { data: { reason: 'No longer needed' } });
      expect(result).toEqual(response);
    });
  });

  // --- openElection ---
  describe('openElection', () => {
    it('should POST to /elections/:id/open', async () => {
      const election = { id: 'el1', status: 'open' };
      mockPost.mockResolvedValueOnce({ data: election });

      const result = await electionService.openElection('el1');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/open');
      expect(result).toEqual(election);
    });
  });

  // --- closeElection ---
  describe('closeElection', () => {
    it('should POST to /elections/:id/close', async () => {
      const election = { id: 'el1', status: 'closed' };
      mockPost.mockResolvedValueOnce({ data: election });

      const result = await electionService.closeElection('el1');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/close');
      expect(result).toEqual(election);
    });
  });

  // --- rollbackElection ---
  describe('rollbackElection', () => {
    it('should POST reason to /elections/:id/rollback', async () => {
      const response = { success: true, election: { id: 'el1' }, message: 'Rolled back', notifications_sent: 5 };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.rollbackElection('el1', 'Error in setup');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/rollback', { reason: 'Error in setup' });
      expect(result).toEqual(response);
    });
  });

  // --- getCandidates ---
  describe('getCandidates', () => {
    it('should GET /elections/:id/candidates', async () => {
      const candidates = [{ id: 'c1', name: 'John Smith' }];
      mockGet.mockResolvedValueOnce({ data: candidates });

      const result = await electionService.getCandidates('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/candidates');
      expect(result).toEqual(candidates);
    });
  });

  // --- createCandidate ---
  describe('createCandidate', () => {
    it('should POST candidate data to /elections/:id/candidates', async () => {
      const candidateData = { user_id: 'u1', position: 'President' };
      const candidate = { id: 'c1', ...candidateData };
      mockPost.mockResolvedValueOnce({ data: candidate });

      const result = await electionService.createCandidate('el1', candidateData as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/candidates', candidateData);
      expect(result).toEqual(candidate);
    });
  });

  // --- updateCandidate ---
  describe('updateCandidate', () => {
    it('should PATCH /elections/:electionId/candidates/:candidateId', async () => {
      const updateData = { bio: 'Updated bio' };
      const updated = { id: 'c1', bio: 'Updated bio' };
      mockPatch.mockResolvedValueOnce({ data: updated });

      const result = await electionService.updateCandidate('el1', 'c1', updateData as never);

      expect(mockPatch).toHaveBeenCalledWith('/elections/el1/candidates/c1', updateData);
      expect(result).toEqual(updated);
    });
  });

  // --- deleteCandidate ---
  describe('deleteCandidate', () => {
    it('should DELETE /elections/:electionId/candidates/:candidateId', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.deleteCandidate('el1', 'c1');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1/candidates/c1');
    });
  });

  // --- checkEligibility ---
  describe('checkEligibility', () => {
    it('should GET /elections/:id/eligibility', async () => {
      const eligibility = { eligible: true, reason: null };
      mockGet.mockResolvedValueOnce({ data: eligibility });

      const result = await electionService.checkEligibility('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/eligibility');
      expect(result).toEqual(eligibility);
    });
  });

  // --- castVote ---
  describe('castVote', () => {
    it('should POST vote data to /elections/:id/vote', async () => {
      const voteData = { candidate_id: 'c1', ballot_item_id: 'bi1' };
      const vote = { id: 'v1', ...voteData };
      mockPost.mockResolvedValueOnce({ data: vote });

      const result = await electionService.castVote('el1', voteData as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/vote', voteData);
      expect(result).toEqual(vote);
    });

    it('should propagate errors for ineligible voter', async () => {
      mockPost.mockRejectedValueOnce(new Error('Not eligible to vote'));

      await expect(electionService.castVote('el1', {} as never)).rejects.toThrow('Not eligible to vote');
    });
  });

  // --- getResults ---
  describe('getResults', () => {
    it('should GET /elections/:id/results', async () => {
      const results = { winners: [{ candidate_id: 'c1', votes: 10 }] };
      mockGet.mockResolvedValueOnce({ data: results });

      const result = await electionService.getResults('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/results');
      expect(result).toEqual(results);
    });
  });

  // --- getStats ---
  describe('getStats', () => {
    it('should GET /elections/:id/stats', async () => {
      const stats = { total_votes: 50, turnout_percentage: 75 };
      mockGet.mockResolvedValueOnce({ data: stats });

      const result = await electionService.getStats('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/stats', undefined);
      expect(result).toEqual(stats);
    });
  });

  // --- ballot send jobs ---
  describe('startBallotSendJob', () => {
    it('should POST email data to /elections/:id/ballot-send-jobs', async () => {
      const emailData = { subject: 'Vote Now', send_eligibility_summary: true };
      const job = { id: 'job-1', status: 'queued' };
      mockPost.mockResolvedValueOnce({ data: job });

      const result = await electionService.startBallotSendJob('el1', emailData);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/ballot-send-jobs', emailData);
      expect(result).toEqual(job);
    });
  });

  describe('startReminderSendJob', () => {
    it('should POST the reminder to /elections/:id/reminder-send-jobs', async () => {
      const job = { id: 'job-2', kind: 'reminder', status: 'queued' };
      mockPost.mockResolvedValueOnce({ data: job });

      const result = await electionService.startReminderSendJob('el1', { message: 'Polls close at 9' });

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/reminder-send-jobs', { message: 'Polls close at 9' });
      expect(result).toEqual(job);
    });

    it('should POST an empty body when no overrides are given', async () => {
      mockPost.mockResolvedValueOnce({ data: { id: 'job-3' } });

      await electionService.startReminderSendJob('el1');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/reminder-send-jobs', {});
    });
  });

  describe('waitForBallotSendJob', () => {
    const outcome = {
      success: true,
      recipients_count: 42,
      failed_count: 0,
      skipped_count: 0,
      skipped_details: [],
      message: 'Ballot emails sent to 42 recipient(s)',
    };

    beforeEach(() => {
      vi.useFakeTimers();
      mockGet.mockReset();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('polls until the send completes and resolves with its outcome', async () => {
      mockGet
        .mockResolvedValueOnce({ data: { id: 'job-1', status: 'running', result: null, error: null } })
        .mockResolvedValueOnce({ data: { id: 'job-1', status: 'completed', result: outcome, error: null } });

      const pending = electionService.waitForBallotSendJob('el1', 'job-1');
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toEqual(outcome);
      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(mockGet).toHaveBeenCalledWith('/elections/el1/ballot-send-jobs/job-1');
    });

    it("rejects with the server's reason when the send failed", async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          id: 'job-1',
          status: 'failed',
          result: null,
          error: 'Ballot emails cannot be sent for a closed election',
        },
      });

      const pending = electionService.waitForBallotSendJob('el1', 'job-1');
      const assertion = expect(pending).rejects.toThrow('Ballot emails cannot be sent for a closed election');
      await vi.runAllTimersAsync();
      await assertion;
    });

    it('drops a result that arrives after the page was left', async () => {
      // Sign-out unmounts the page while the status check is in flight; the
      // result names recipients and must not be shown on the sign-in screen.
      let cancelled = false;
      mockGet.mockImplementationOnce(() => {
        cancelled = true;
        return Promise.resolve({ data: { id: 'job-1', status: 'failed', result: null, error: 'Bounced: a member' } });
      });

      const pending = electionService.waitForBallotSendJob('el1', 'job-1', () => cancelled);
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toBeNull();
    });

    it('rides out a dropped status check rather than reporting the send as failed', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Network Error'))
        .mockResolvedValueOnce({ data: { id: 'job-1', status: 'completed', result: outcome, error: null } });

      const pending = electionService.waitForBallotSendJob('el1', 'job-1');
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toEqual(outcome);
    });

    it('gives up, saying the send may still be running, after repeated failed checks', async () => {
      mockGet.mockRejectedValue(new Error('Network Error'));

      const pending = electionService.waitForBallotSendJob('el1', 'job-1');
      const assertion = expect(pending).rejects.toThrow(/may still be running/);
      await vi.runAllTimersAsync();
      await assertion;
    });

    it('stops polling and resolves null once cancelled', async () => {
      const pending = electionService.waitForBallotSendJob('el1', 'job-1', () => true);
      await vi.runAllTimersAsync();

      await expect(pending).resolves.toBeNull();
      expect(mockGet).not.toHaveBeenCalled();
    });
  });

  // --- bulkCastVotes ---
  describe('bulkCastVotes', () => {
    it('should POST bulk votes to /elections/:id/vote/bulk', async () => {
      const votes = [
        { candidate_id: 'c1', position: 'Chief' },
        { candidate_id: 'c2', position: 'Chief' },
      ];
      const response = [{ id: 'v1', election_id: 'el1', candidate_id: 'c1', voted_at: '2026-01-01' }];
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.bulkCastVotes('el1', votes);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/vote/bulk', { election_id: 'el1', votes });
      expect(result).toEqual(response);
    });

    it('should include vote_rank for ranked-choice bulk votes', async () => {
      const votes = [
        { candidate_id: 'c1', position: 'Chief', vote_rank: 1 },
        { candidate_id: 'c2', position: 'Chief', vote_rank: 2 },
      ];
      mockPost.mockResolvedValueOnce({ data: [] });

      await electionService.bulkCastVotes('el1', votes);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/vote/bulk', { election_id: 'el1', votes });
    });
  });

  // --- getPackageRecipients ---
  describe('getPackageRecipients', () => {
    it('should GET /elections/:id/package-recipients with mode and unwrap', async () => {
      const recipients = [{ user_id: 'u1', name: 'Sue', email: 'sue@dept.org' }];
      mockGet.mockResolvedValueOnce({ data: { recipients } });

      const result = await electionService.getPackageRecipients('el1', 'leadership');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/package-recipients', {
        params: { mode: 'leadership' },
      });
      expect(result).toEqual(recipients);
    });
  });

  // --- downloadPackagePdf ---
  describe('downloadPackagePdf', () => {
    it('should GET /elections/:id/package-pdf as a blob', async () => {
      const blob = new Blob(['%PDF'], { type: 'application/pdf' });
      mockGet.mockResolvedValueOnce({ data: blob });

      const result = await electionService.downloadPackagePdf('el1', 'full');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/package-pdf', {
        params: { variant: 'full' },
        responseType: 'blob',
      });
      expect(result).toBe(blob);
    });
  });

  // --- startPackageSendJob ---
  describe('startPackageSendJob', () => {
    it('should POST the edited recipient list to /elections/:id/package-send-jobs', async () => {
      const payload = {
        recipient_emails: ['sue@dept.org', 'counsel@lawfirm.example'],
        message: 'See attached',
        include_full_roster: true,
      };
      const job = { id: 'job-4', kind: 'package', status: 'queued' };
      mockPost.mockResolvedValueOnce({ data: job });

      const result = await electionService.startPackageSendJob('el1', payload);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/package-send-jobs', payload);
      expect(result).toEqual(job);
    });
  });

  // --- getBallotTemplates ---
  describe('getBallotTemplates', () => {
    it('should GET ballot templates from /elections/templates/ballot-items and unwrap', async () => {
      const templates = [{ id: 'bt1', name: 'Standard Ballot' }];
      mockGet.mockResolvedValueOnce({ data: { templates } });

      const result = await electionService.getBallotTemplates();

      expect(mockGet).toHaveBeenCalledWith('/elections/templates/ballot-items');
      expect(result).toEqual(templates);
    });
  });

  describe('saved ballot templates', () => {
    it('lists organization ballot templates', async () => {
      const templates = [{ id: 'saved-1', name: 'Annual ballot', ballot_items: [] }];
      mockGet.mockResolvedValueOnce({ data: templates });

      await expect(electionService.getSavedBallotTemplates()).resolves.toEqual(templates);
      expect(mockGet).toHaveBeenCalledWith('/elections/templates/saved-ballots');
    });

    it('saves configuration-only ballot data', async () => {
      const payload: Parameters<typeof electionService.saveBallotTemplate>[0] = {
        name: 'Annual ballot',
        voting_method: 'simple_majority',
        allow_write_ins: false,
        ballot_items: [
          {
            id: 'item-1',
            type: 'general_vote',
            title: 'Approve',
            eligible_voter_types: ['all'],
            vote_type: 'approval',
            require_attendance: true,
          },
        ],
      };
      mockPost.mockResolvedValueOnce({ data: { id: 'saved-1', ...payload } });

      await electionService.saveBallotTemplate(payload);
      expect(mockPost).toHaveBeenCalledWith('/elections/templates/saved-ballots', payload);
    });

    it('deletes a saved ballot by id', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.deleteSavedBallotTemplate('saved-1');
      expect(mockDelete).toHaveBeenCalledWith('/elections/templates/saved-ballots/saved-1');
    });
  });

  // --- getAttendees ---
  describe('getAttendees', () => {
    it('should GET /elections/:id/attendees', async () => {
      const data = { attendees: [{ user_id: 'u1', name: 'John' }] };
      mockGet.mockResolvedValueOnce({ data });

      const result = await electionService.getAttendees('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/attendees');
      expect(result).toEqual(data);
    });
  });

  // --- checkInAttendee ---
  describe('checkInAttendee', () => {
    it('should POST user_id to /elections/:id/attendees', async () => {
      const response = { success: true, user_id: 'u1' };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.checkInAttendee('el1', 'u1');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/attendees', { user_id: 'u1' });
      expect(result).toEqual(response);
    });
  });

  // --- removeAttendee ---
  describe('removeAttendee', () => {
    it('should DELETE /elections/:electionId/attendees/:userId', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.removeAttendee('el1', 'u1');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1/attendees/u1');
    });
  });

  // --- lookupBallot ---
  describe('lookupBallot', () => {
    it('should POST the token in the body (never a URL) to /elections/ballot/lookup', async () => {
      const lookup = {
        election: { id: 'el1', title: 'Board Election' },
        candidates: [{ id: 'c1', name: 'Jane' }],
      };
      mockPost.mockResolvedValueOnce({ data: lookup });

      const result = await electionService.lookupBallot('tok-abc123');

      expect(mockPost).toHaveBeenCalledWith('/elections/ballot/lookup', { token: 'tok-abc123' });
      expect(result).toEqual(lookup);
    });
  });

  // --- submitBallot ---
  describe('submitBallot', () => {
    it('should POST votes with token to /elections/ballot/vote/bulk', async () => {
      const votes = [{ ballot_item_id: 'bi1', candidate_id: 'c1' }];
      const response = { success: true, votes_cast: 1 };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.submitBallot('tok-abc123', votes);

      expect(mockPost).toHaveBeenCalledWith('/elections/ballot/vote/bulk', { votes, token: 'tok-abc123' });
      expect(result).toEqual(response);
    });

    it('should pass multi-select and ranked payload forms through unchanged', async () => {
      const votes = [
        { ballot_item_id: 'bi1', candidate_ids: ['c1', 'c2'] },
        { ballot_item_id: 'bi2', rankings: ['c3', 'c1'] },
      ];
      mockPost.mockResolvedValueOnce({ data: { success: true, votes_cast: 4 } });

      await electionService.submitBallot('tok-abc123', votes);

      expect(mockPost).toHaveBeenCalledWith('/elections/ballot/vote/bulk', { votes, token: 'tok-abc123' });
    });
  });

  // --- verifyIntegrity ---
  describe('verifyIntegrity', () => {
    it('should GET /elections/:id/integrity', async () => {
      const integrityResult = { valid: true, issues: [] };
      mockGet.mockResolvedValueOnce({ data: integrityResult });

      const result = await electionService.verifyIntegrity('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/integrity');
      expect(result).toEqual(integrityResult);
    });
  });

  // --- getForensics ---
  describe('getForensics', () => {
    it('should GET /elections/:id/forensics', async () => {
      const report = { anomalies: [], summary: 'No issues found' };
      mockGet.mockResolvedValueOnce({ data: report });

      const result = await electionService.getForensics('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/forensics');
      expect(result).toEqual(report);
    });
  });

  // --- softDeleteVote ---
  describe('softDeleteVote', () => {
    it('should DELETE /elections/:electionId/votes/:voteId with reason param', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.softDeleteVote('el1', 'v1', 'Duplicate vote');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1/votes/v1', { params: { reason: 'Duplicate vote' } });
    });

    it('sends a receipt in the body, not the URL', async () => {
      mockPost.mockResolvedValueOnce({});
      const receipt = 'a'.repeat(64);

      await electionService.softDeleteVote('el1', receipt, 'Duplicate vote');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/votes/void-by-receipt', {
        receipt,
        reason: 'Duplicate vote',
      });
    });
  });

  // --- getVoterOverrides ---
  describe('getVoterOverrides', () => {
    it('should GET /elections/:id/voter-overrides and unwrap overrides', async () => {
      const overrides = [{ user_id: 'u1', override_type: 'allow' }];
      mockGet.mockResolvedValueOnce({ data: { overrides } });

      const result = await electionService.getVoterOverrides('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/voter-overrides');
      expect(result).toEqual(overrides);
    });
  });

  // --- addVoterOverride ---
  describe('addVoterOverride', () => {
    it('should POST to /elections/:id/voter-overrides', async () => {
      const data = { user_id: 'u1', override_type: 'allow' };
      const override = { id: 'vo1', ...data };
      mockPost.mockResolvedValueOnce({ data: override });

      const result = await electionService.addVoterOverride('el1', data as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/voter-overrides', data);
      expect(result).toEqual(override);
    });
  });

  // --- removeVoterOverride ---
  describe('removeVoterOverride', () => {
    it('should DELETE /elections/:electionId/voter-overrides/:userId', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.removeVoterOverride('el1', 'u1');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1/voter-overrides/u1');
    });
  });

  // --- bulkAddVoterOverrides ---
  describe('bulkAddVoterOverrides', () => {
    it('should POST to /elections/:id/voter-overrides/bulk', async () => {
      const data = { user_ids: ['u1', 'u2'], override_type: 'allow' };
      const response = { added: 2, skipped: 0 };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.bulkAddVoterOverrides('el1', data as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/voter-overrides/bulk', data);
      expect(result).toEqual(response);
    });
  });

  // --- getProxyAuthorizations ---
  describe('getProxyAuthorizations', () => {
    it('should GET /elections/:id/proxy-authorizations', async () => {
      const data = { authorizations: [{ id: 'pa1' }], proxy_voting_enabled: true };
      mockGet.mockResolvedValueOnce({ data });

      const result = await electionService.getProxyAuthorizations('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/proxy-authorizations');
      expect(result).toEqual(data);
    });
  });

  // --- addProxyAuthorization ---
  describe('addProxyAuthorization', () => {
    it('should POST to /elections/:id/proxy-authorizations', async () => {
      const data = { voter_id: 'u1', proxy_id: 'u2' };
      const authorization = { id: 'pa1', ...data };
      mockPost.mockResolvedValueOnce({ data: authorization });

      const result = await electionService.addProxyAuthorization('el1', data as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/proxy-authorizations', data);
      expect(result).toEqual(authorization);
    });
  });

  // --- revokeProxyAuthorization ---
  describe('revokeProxyAuthorization', () => {
    it('should DELETE /elections/:electionId/proxy-authorizations/:authorizationId', async () => {
      mockDelete.mockResolvedValueOnce({});

      await electionService.revokeProxyAuthorization('el1', 'pa1');

      expect(mockDelete).toHaveBeenCalledWith('/elections/el1/proxy-authorizations/pa1');
    });
  });

  // --- castProxyVote ---
  describe('castProxyVote', () => {
    it('should POST proxy vote data to /elections/:id/proxy-vote', async () => {
      const data = { voter_id: 'u1', candidate_id: 'c1' };
      const vote = { id: 'v1', ...data };
      mockPost.mockResolvedValueOnce({ data: vote });

      const result = await electionService.castProxyVote('el1', data as never);

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/proxy-vote', data);
      expect(result).toEqual(vote);
    });
  });

  // --- sendReport ---
  describe('sendReport', () => {
    it('should POST to /elections/:id/send-report', async () => {
      const response = { success: true, message: 'Report sent' };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.sendReport('el1');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/send-report');
      expect(result).toEqual(response);
    });
  });

  // --- verifyReceipt ---
  describe('verifyReceipt', () => {
    it('should POST the receipt in the body, never the query string', async () => {
      const response = { verified: true, message: 'Vote recorded', voted_at: '2026-01-01T00:00:00', position: 'Chief' };
      mockPost.mockResolvedValueOnce({ data: response });

      const result = await electionService.verifyReceipt('el1', 'abc123hash');

      expect(mockPost).toHaveBeenCalledWith('/elections/el1/verify-receipt', { receipt: 'abc123hash' });
      expect(mockGet).not.toHaveBeenCalled();
      expect(result).toEqual(response);
    });
  });

  // --- member ballot (2026-10-05 convergence) ---
  describe('member ballot', () => {
    it('reads the ballot, with the proxy authorization only when one is chosen', async () => {
      mockGet.mockResolvedValue({ data: { items: [] } });

      await electionService.getMemberBallot('el1');
      await electionService.getMemberBallot('el1', 'auth-1');

      expect(mockGet).toHaveBeenNthCalledWith(1, '/elections/el1/ballot', { params: undefined });
      expect(mockGet).toHaveBeenNthCalledWith(2, '/elections/el1/ballot', {
        params: { proxy_authorization_id: 'auth-1' },
      });
    });

    it('posts the ballot in the emailed shape', async () => {
      mockPost.mockResolvedValue({ data: { votes_cast: 1 } });
      const votes = [{ ballot_item_id: 'budget', choice: 'approve' }];

      await electionService.submitMemberBallot('el1', votes);
      await electionService.submitMemberBallot('el1', votes, 'auth-1');

      expect(mockPost).toHaveBeenNthCalledWith(1, '/elections/el1/ballot', { votes });
      expect(mockPost).toHaveBeenNthCalledWith(2, '/elections/el1/ballot', {
        votes,
        proxy_authorization_id: 'auth-1',
      });
    });

    it('lists the proxies the member holds', async () => {
      mockGet.mockResolvedValue({ data: { proxies: [] } });

      await electionService.getMyProxies('el1');

      expect(mockGet).toHaveBeenCalledWith('/elections/el1/ballot/proxies');
    });
  });
});
