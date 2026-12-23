/**
 * electionService — extracted from services/api.ts
 */

import type { AxiosRequestConfig } from 'axios';
import api from './apiClient';
import { BALLOT_SEND_POLL_INTERVAL_MS, BALLOT_SEND_POLL_MAX_FAILURES } from '../constants/config';
import { BallotSendJobStatus } from '../constants/enums';
import type {
  Attendee,
  AttendeeCheckInResponse,
  BallotItem,
  BallotItemVote,
  BallotLookupResponse,
  MemberBallotResponse,
  MyProxyAuthorizationsResponse,
  BallotSubmissionResponse,
  BallotTemplate,
  BulkVoteItem,
  Candidate,
  CandidateCreate,
  CandidateUpdate,
  Election,
  ElectionCreate,
  ElectionDeleteResponse,
  ElectionListItem,
  ElectionReportResponse,
  ElectionResults,
  ElectionSettings,
  AttendancePeriodQuery,
  ElectionAttendance,
  ElectoratePreview,
  MemberMeetings,
  ElectoratePreviewRequest,
  MemberVotingEligibility,
  MemberVotingEligibilityUpdate,
  MyElectionEligibility,
  ElectionStats,
  ElectionUpdate,
  EligibilityRoster,
  BallotSendJob,
  EmailBallot,
  EmailBallotResponse,
  ForensicsReport,
  ImportMeetingAttendeesResponse,
  ManualBallotBatch,
  PackageRecipient,
  PackageVariant,
  PreMeetingPackageSend,
  ProxyAuthorization,
  ProxyAuthorizationCreate,
  ProxyAuthorizationList,
  ProxyVoteCreate,
  VotingMethod,
  SavedBallotTemplate,
  Vote,
  VoteCreate,
  VoteIntegrityResult,
  VoteReceiptResponse,
  VoterEligibility,
  VoterOverride,
  VoterOverrideCreate,
  BulkVoterOverrideCreate,
  BulkVoterOverrideResult,
} from '../types/election';
import { asArray } from '../utils/asArray';

export const electionService = {
  /**
   * Get all elections
   */
  async getElections(statusFilter?: string): Promise<ElectionListItem[]> {
    const response = await api.get<ElectionListItem[]>('/elections', {
      params: { status_filter: statusFilter },
    });
    return asArray(response.data);
  },

  async getElectionsByEvent(eventId: string): Promise<ElectionListItem[]> {
    const response = await api.get<ElectionListItem[]>('/elections', {
      params: { event_id: eventId },
    });
    return asArray(response.data);
  },

  async getElectionsByMeeting(meetingId: string): Promise<ElectionListItem[]> {
    const response = await api.get<ElectionListItem[]>('/elections', {
      params: { meeting_id: meetingId },
    });
    return asArray(response.data);
  },

  /**
   * Get a specific election
   */
  async getElection(electionId: string): Promise<Election> {
    const response = await api.get<Election>(`/elections/${electionId}`);
    return response.data;
  },

  /**
   * Create a new election
   */
  async createElection(electionData: ElectionCreate): Promise<Election> {
    const response = await api.post<Election>('/elections', electionData);
    return response.data;
  },

  /**
   * Update an election
   */
  async updateElection(electionId: string, electionData: ElectionUpdate): Promise<Election> {
    const response = await api.patch<Election>(`/elections/${electionId}`, electionData);
    return response.data;
  },

  /**
   * Delete an election (reason required for non-draft elections)
   */
  async deleteElection(electionId: string, reason?: string): Promise<ElectionDeleteResponse> {
    const response = await api.delete<ElectionDeleteResponse>(`/elections/${electionId}`, {
      data: reason ? { reason } : undefined,
    });
    return response.data;
  },

  /**
   * Open an election for voting
   */
  async openElection(electionId: string): Promise<Election> {
    const response = await api.post<Election>(`/elections/${electionId}/open`);
    return response.data;
  },

  /**
   * Close an election
   */
  async closeElection(electionId: string): Promise<Election> {
    const response = await api.post<Election>(`/elections/${electionId}/close`);
    return response.data;
  },

  /**
   * Rollback an election to previous status
   */
  async rollbackElection(
    electionId: string,
    reason: string,
    newEndDate?: string
  ): Promise<{ success: boolean; election: Election; message: string; notifications_sent: number }> {
    const response = await api.post<{
      success: boolean;
      election: Election;
      message: string;
      notifications_sent: number;
    }>(`/elections/${electionId}/rollback`, newEndDate ? { reason, new_end_date: newEndDate } : { reason });
    return response.data;
  },

  /**
   * Get candidates for an election
   */
  async getCandidates(electionId: string): Promise<Candidate[]> {
    const response = await api.get<Candidate[]>(`/elections/${electionId}/candidates`);
    return asArray(response.data);
  },

  /**
   * Add a candidate to an election
   */
  async createCandidate(electionId: string, candidateData: CandidateCreate): Promise<Candidate> {
    const response = await api.post<Candidate>(`/elections/${electionId}/candidates`, candidateData);
    return response.data;
  },

  /**
   * Update a candidate
   */
  async updateCandidate(electionId: string, candidateId: string, candidateData: CandidateUpdate): Promise<Candidate> {
    const response = await api.patch<Candidate>(`/elections/${electionId}/candidates/${candidateId}`, candidateData);
    return response.data;
  },

  /**
   * Delete a candidate
   */
  async deleteCandidate(electionId: string, candidateId: string): Promise<void> {
    await api.delete(`/elections/${electionId}/candidates/${candidateId}`);
  },

  /**
   * Check voter eligibility
   */
  async checkEligibility(electionId: string): Promise<VoterEligibility> {
    const response = await api.get<VoterEligibility>(`/elections/${electionId}/eligibility`);
    return response.data;
  },

  /**
   * Cast a vote
   */
  async castVote(electionId: string, voteData: VoteCreate): Promise<Vote> {
    const response = await api.post<Vote>(`/elections/${electionId}/vote`, voteData);
    return response.data;
  },

  /**
   * Get election results
   */
  async getResults(electionId: string): Promise<ElectionResults> {
    const response = await api.get<ElectionResults>(`/elections/${electionId}/results`);
    return response.data;
  },

  /**
   * Get election statistics
   */
  async getStats(electionId: string, config?: AxiosRequestConfig): Promise<ElectionStats> {
    const response = await api.get<ElectionStats>(`/elections/${electionId}/stats`, config);
    return response.data;
  },

  /**
   * Queue ballot notification emails. The send runs on the server after this
   * returns; follow it with {@link waitForBallotSendJob}. Answers 409 while
   * another send for the election is still running.
   */
  async startBallotSendJob(electionId: string, emailData: EmailBallot): Promise<BallotSendJob> {
    const response = await api.post<BallotSendJob>(`/elections/${electionId}/ballot-send-jobs`, emailData);
    return response.data;
  },

  async getBallotSendJob(electionId: string, jobId: string): Promise<BallotSendJob> {
    const response = await api.get<BallotSendJob>(`/elections/${electionId}/ballot-send-jobs/${jobId}`);
    return response.data;
  },

  /**
   * Poll a queued ballot send until it finishes, resolving with its outcome.
   *
   * Rejects with the server's reason when the send failed, and after
   * BALLOT_SEND_POLL_MAX_FAILURES status checks in a row could not be made.
   * Resolves `null` once `isCancelled()` turns true (the page unmounted); the
   * send itself carries on regardless.
   */
  async waitForBallotSendJob(
    electionId: string,
    jobId: string,
    isCancelled: () => boolean = () => false
  ): Promise<EmailBallotResponse | null> {
    let consecutiveFailures = 0;
    for (;;) {
      await new Promise((resolve) => setTimeout(resolve, BALLOT_SEND_POLL_INTERVAL_MS));
      if (isCancelled()) return null;
      let job: BallotSendJob;
      try {
        job = await electionService.getBallotSendJob(electionId, jobId);
        consecutiveFailures = 0;
      } catch {
        if (isCancelled()) return null;
        consecutiveFailures += 1;
        if (consecutiveFailures >= BALLOT_SEND_POLL_MAX_FAILURES) {
          throw new Error(
            'Could not check on the ballot send. It may still be running: refresh the page to see who has received a ballot before sending again.'
          );
        }
        continue;
      }
      // Checked again after the request as well as before it: a member who
      // signs out (or leaves the page) while a status check is in flight
      // unmounts the page, and the result names the recipients it missed —
      // shown then, it would sit on the sign-in screen of a shared computer.
      if (isCancelled()) return null;
      if (job.status === BallotSendJobStatus.COMPLETED && job.result) return job.result;
      if (job.status === BallotSendJobStatus.FAILED) {
        throw new Error(job.error || 'The ballot send failed.');
      }
    }
  },

  /**
   * Cast votes atomically in bulk (approval / ranked-choice / multi-position).
   * Either every vote is recorded or none are.
   */
  async bulkCastVotes(electionId: string, votes: BulkVoteItem[]): Promise<Vote[]> {
    const response = await api.post<Vote[]>(`/elections/${electionId}/vote/bulk`, { election_id: electionId, votes });
    return asArray(response.data);
  },

  /**
   * Get ballot templates
   */
  async getBallotTemplates(): Promise<BallotTemplate[]> {
    const response = await api.get<{ templates: BallotTemplate[] }>('/elections/templates/ballot-items');
    return asArray(response.data?.templates);
  },

  async getSavedBallotTemplates(): Promise<SavedBallotTemplate[]> {
    const response = await api.get<SavedBallotTemplate[]>('/elections/templates/saved-ballots');
    return asArray(response.data);
  },

  async saveBallotTemplate(payload: {
    name: string;
    description?: string;
    ballot_items: BallotItem[];
    voting_method: VotingMethod;
    allow_write_ins: boolean;
  }): Promise<SavedBallotTemplate> {
    const response = await api.post<SavedBallotTemplate>('/elections/templates/saved-ballots', payload);
    return response.data;
  },

  async deleteSavedBallotTemplate(templateId: string): Promise<void> {
    await api.delete(`/elections/templates/saved-ballots/${templateId}`);
  },

  /**
   * Get attendees for an election meeting
   */
  async getAttendees(electionId: string): Promise<{ attendees: Attendee[] }> {
    const response = await api.get<{ attendees: Attendee[] }>(`/elections/${electionId}/attendees`);
    return response.data;
  },

  /**
   * Check in an attendee at an election meeting
   */
  async checkInAttendee(electionId: string, userId: string): Promise<AttendeeCheckInResponse> {
    const response = await api.post<AttendeeCheckInResponse>(`/elections/${electionId}/attendees`, { user_id: userId });
    return response.data;
  },

  /**
   * Remove an attendee from an election meeting
   */
  async removeAttendee(electionId: string, userId: string): Promise<void> {
    await api.delete(`/elections/${electionId}/attendees/${userId}`);
  },

  /**
   * Import attendees from the linked meeting into the election
   */
  async importMeetingAttendees(electionId: string): Promise<ImportMeetingAttendeesResponse> {
    const response = await api.post<ImportMeetingAttendeesResponse>(
      `/elections/${electionId}/import-meeting-attendees`
    );
    return response.data;
  },

  /**
   * Look up a ballot by voting token (public/anonymous access).
   * Returns the minimal BallotElection view plus candidates in one call —
   * no roster/PII fields. POST with the token in the body so the live
   * credential never appears in a URL (server/proxy logs, history).
   */
  async lookupBallot(token: string): Promise<BallotLookupResponse> {
    const response = await api.post<BallotLookupResponse>('/elections/ballot/lookup', { token });
    return response.data;
  },

  /**
   * The signed-in member's in-app ballot, or — with a proxy authorization —
   * the ballot of the member whose proxy they hold.
   */
  async getMemberBallot(electionId: string, proxyAuthorizationId?: string): Promise<MemberBallotResponse> {
    const response = await api.get<MemberBallotResponse>(`/elections/${electionId}/ballot`, {
      params: proxyAuthorizationId ? { proxy_authorization_id: proxyAuthorizationId } : undefined,
    });
    return response.data;
  },

  /**
   * Cast the in-app ballot (the emailed ballot's shape), atomically.
   */
  async submitMemberBallot(
    electionId: string,
    votes: BallotItemVote[],
    proxyAuthorizationId?: string
  ): Promise<BallotSubmissionResponse> {
    const response = await api.post<BallotSubmissionResponse>(`/elections/${electionId}/ballot`, {
      votes,
      ...(proxyAuthorizationId ? { proxy_authorization_id: proxyAuthorizationId } : {}),
    });
    return response.data;
  },

  /**
   * The proxies the signed-in member holds in this election.
   */
  async getMyProxies(electionId: string): Promise<MyProxyAuthorizationsResponse> {
    const response = await api.get<MyProxyAuthorizationsResponse>(`/elections/${electionId}/ballot/proxies`);
    return response.data;
  },

  /**
   * Submit a ballot using a voting token
   */
  async submitBallot(token: string, votes: BallotItemVote[]): Promise<BallotSubmissionResponse> {
    const response = await api.post<BallotSubmissionResponse>('/elections/ballot/vote/bulk', { votes, token });
    return response.data;
  },

  /**
   * Verify vote integrity for an election
   */
  async verifyIntegrity(electionId: string): Promise<VoteIntegrityResult> {
    const response = await api.get<VoteIntegrityResult>(`/elections/${electionId}/integrity`);
    return response.data;
  },

  /**
   * Get forensics report for an election
   */
  async getForensics(electionId: string): Promise<ForensicsReport> {
    const response = await api.get<ForensicsReport>(`/elections/${electionId}/forensics`);
    return response.data;
  },

  /**
   * Soft-delete (void) a vote
   */
  async softDeleteVote(electionId: string, reference: string, reason: string): Promise<void> {
    if (/^[a-f0-9]{64}$/i.test(reference)) {
      await api.post(`/elections/${electionId}/votes/void-by-receipt`, { receipt: reference, reason });
    } else {
      await api.delete(`/elections/${electionId}/votes/${encodeURIComponent(reference)}`, { params: { reason } });
    }
  },

  /**
   * Get voter overrides for an election
   */
  async getVoterOverrides(electionId: string): Promise<VoterOverride[]> {
    const response = await api.get<{ overrides: VoterOverride[] }>(`/elections/${electionId}/voter-overrides`);
    return asArray(response.data?.overrides);
  },

  /**
   * Add a voter override
   */
  async addVoterOverride(electionId: string, data: VoterOverrideCreate): Promise<VoterOverride> {
    const response = await api.post<VoterOverride>(`/elections/${electionId}/voter-overrides`, data);
    return response.data;
  },

  /**
   * Remove a voter override
   */
  async removeVoterOverride(electionId: string, userId: string): Promise<void> {
    await api.delete(`/elections/${electionId}/voter-overrides/${userId}`);
  },

  /**
   * Bulk add voter overrides
   */
  async bulkAddVoterOverrides(electionId: string, data: BulkVoterOverrideCreate): Promise<BulkVoterOverrideResult> {
    const response = await api.post<BulkVoterOverrideResult>(`/elections/${electionId}/voter-overrides/bulk`, data);
    return response.data;
  },

  /**
   * Get proxy authorizations for an election
   */
  async getProxyAuthorizations(electionId: string): Promise<ProxyAuthorizationList> {
    const response = await api.get<ProxyAuthorizationList>(`/elections/${electionId}/proxy-authorizations`);
    return response.data;
  },

  /**
   * Add a proxy authorization
   */
  async addProxyAuthorization(electionId: string, data: ProxyAuthorizationCreate): Promise<ProxyAuthorization> {
    const response = await api.post<ProxyAuthorization>(`/elections/${electionId}/proxy-authorizations`, data);
    return response.data;
  },

  /**
   * Revoke a proxy authorization
   */
  async revokeProxyAuthorization(electionId: string, authorizationId: string): Promise<void> {
    await api.delete(`/elections/${electionId}/proxy-authorizations/${authorizationId}`);
  },

  /**
   * Cast a proxy vote
   */
  async castProxyVote(electionId: string, data: ProxyVoteCreate): Promise<Vote> {
    const response = await api.post<Vote>(`/elections/${electionId}/proxy-vote`, data);
    return response.data;
  },

  /**
   * Each active member's meeting attendance over a period, and whether they
   * may vote in this election (its eligibility roster's answer).
   */
  async getElectionAttendance(electionId: string, query: AttendancePeriodQuery): Promise<ElectionAttendance> {
    const response = await api.get<ElectionAttendance>(`/elections/${electionId}/attendance`, {
      params: query,
      // meeting_type repeats (?meeting_type=a&meeting_type=b), as FastAPI reads a list.
      paramsSerializer: { indexes: null },
    });
    return response.data;
  },

  /** One member's meetings over a period, newest first. */
  async getMemberMeetings(electionId: string, userId: string, query: AttendancePeriodQuery): Promise<MemberMeetings> {
    const response = await api.get<MemberMeetings>(`/elections/${electionId}/attendance/${userId}/meetings`, {
      params: query,
      paramsSerializer: { indexes: null },
    });
    return response.data;
  },

  /**
   * Count how many active members a new election with these voter rules
   * would admit today (the same check the ballot send applies).
   */
  async previewElectorate(request: ElectoratePreviewRequest): Promise<ElectoratePreview> {
    const response = await api.post<ElectoratePreview>('/elections/eligibility-preview', request);
    return response.data;
  },

  /**
   * Get organization-level election settings
   */
  async getSettings(): Promise<ElectionSettings> {
    const response = await api.get<ElectionSettings>('/elections/settings');
    return response.data;
  },

  /**
   * Update organization-level election settings
   */
  async updateSettings(data: Partial<ElectionSettings>): Promise<ElectionSettings> {
    const response = await api.patch<ElectionSettings>('/elections/settings', data);
    return response.data;
  },

  /**
   * A member's voting waiting period and any per-member override
   */
  async getMemberVotingEligibility(userId: string): Promise<MemberVotingEligibility> {
    const response = await api.get<MemberVotingEligibility>(`/elections/members/${userId}/voting-eligibility`);
    return response.data;
  },

  /**
   * Set or clear a member's waiting-period override
   */
  async updateMemberVotingEligibility(
    userId: string,
    data: MemberVotingEligibilityUpdate
  ): Promise<MemberVotingEligibility> {
    const response = await api.put<MemberVotingEligibility>(`/elections/members/${userId}/voting-eligibility`, data);
    return response.data;
  },

  /**
   * The signed-in member's own typical eligibility per meeting kind
   */
  async getMyEligibility(): Promise<MyElectionEligibility> {
    const response = await api.get<MyElectionEligibility>('/elections/me/eligibility');
    return response.data;
  },

  /**
   * Get non-voters for an election (eligible voters who haven't voted yet)
   */
  async getNonVoters(
    electionId: string
  ): Promise<{ non_voters: Array<{ id: string; full_name: string; email: string }>; count: number }> {
    const response = await api.get<{
      non_voters: Array<{ id: string; full_name: string; email: string }>;
      count: number;
    }>(`/elections/${electionId}/non-voters`);
    return response.data;
  },

  /**
   * Open the nomination phase for a draft positional election.
   */
  async openNominations(electionId: string): Promise<Election> {
    const response = await api.post<Election>(`/elections/${electionId}/open-nominations`);
    return response.data;
  },

  /**
   * Close the nomination phase, returning the election to draft.
   */
  async closeNominations(electionId: string): Promise<Election> {
    const response = await api.post<Election>(`/elections/${electionId}/close-nominations`);
    return response.data;
  },

  /**
   * Nominate a member (or yourself — omit nominee_user_id) for a position.
   */
  async createNomination(
    electionId: string,
    payload: { position: string; nominee_user_id?: string | undefined; statement?: string | undefined }
  ): Promise<Candidate> {
    const response = await api.post<Candidate>(`/elections/${electionId}/nominations`, payload);
    return response.data;
  },

  /**
   * Accept your own nomination.
   */
  async acceptNomination(electionId: string, candidateId: string): Promise<{ success: boolean; message: string }> {
    const response = await api.post<{ success: boolean; message: string }>(
      `/elections/${electionId}/nominations/${candidateId}/accept`
    );
    return response.data;
  },

  /**
   * Decline your own nomination (removes the candidate entry).
   */
  async declineNomination(electionId: string, candidateId: string): Promise<{ success: boolean; message: string }> {
    const response = await api.post<{ success: boolean; message: string }>(
      `/elections/${electionId}/nominations/${candidateId}/decline`
    );
    return response.data;
  },

  /**
   * Record an in-room paper-ballot tally (one vote row per ballot,
   * attributed to the recording officer). Ranked-choice contests go in
   * `ranked_ballots`, ballot by ballot; the server refuses totals for them.
   */
  async recordManualBallots(
    electionId: string,
    payload: {
      entries: Array<{ candidate_id: string; count: number }>;
      ranked_ballots?: Array<{ rankings: string[]; count: number }> | undefined;
      notes?: string | undefined;
      allow_over_count?: boolean | undefined;
      ballots_cast?: number | undefined;
      /** Repeated when the same stack is sent again, so it is counted once. */
      client_batch_key?: string | undefined;
    }
  ): Promise<{
    recorded: number;
    batch_id?: string;
    status?: string;
    attestations_required?: number;
    message: string;
  }> {
    const response = await api.post<{
      recorded: number;
      batch_id?: string;
      status?: string;
      attestations_required?: number;
      message: string;
    }>(`/elections/${electionId}/manual-ballots`, payload);
    return response.data;
  },

  /**
   * Create a fresh draft election from an existing election's setup
   * (positions, method, quorum, eligibility, reminders) with new dates.
   */
  async cloneElection(
    electionId: string,
    payload: {
      title: string;
      start_date: string;
      end_date: string;
      nomination_deadline?: string | undefined;
      include_candidates?: boolean | undefined;
    }
  ): Promise<Election> {
    const response = await api.post<Election>(`/elections/${electionId}/clone`, payload);
    return response.data;
  },

  /**
   * Consolidate write-in spelling variants under one candidate. Votes are
   * never mutated — results count merged variants under the target.
   */
  async mergeWriteIns(
    electionId: string,
    payload: { source_candidate_ids: string[]; target_candidate_id: string }
  ): Promise<{ merged: number; message: string }> {
    const response = await api.post<{ merged: number; message: string }>(
      `/elections/${electionId}/write-ins/merge`,
      payload
    );
    return response.data;
  },

  /**
   * Download the official blank paper ballot (PDF) for in-room voting.
   */
  async downloadPrintableBallot(electionId: string): Promise<Blob> {
    const response = await api.get<Blob>(`/elections/${electionId}/printable-ballot`, {
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * Download the certified results package (PDF) for a closed election.
   */
  async downloadCertifiedResults(electionId: string): Promise<Blob> {
    const response = await api.get<Blob>(`/elections/${electionId}/certified-results`, {
      responseType: 'blob',
    });
    return response.data;
  },

  /**
   * List paper-ballot batches with their attestation trail.
   */
  async getManualBallotBatches(electionId: string): Promise<{ batches: ManualBallotBatch[] }> {
    const response = await api.get<{ batches: ManualBallotBatch[] }>(`/elections/${electionId}/manual-ballots`);
    return response.data;
  },

  /**
   * Attest that a paper-ballot batch matches the physical count. The
   * recording officer cannot attest their own batch; once the required
   * number of officers have attested, the batch's votes count in results.
   */
  async attestManualBallots(
    electionId: string,
    batchId: string
  ): Promise<{ attestations: number; required: number; status: string; message: string }> {
    const response = await api.post<{
      attestations: number;
      required: number;
      status: string;
      message: string;
    }>(`/elections/${electionId}/manual-ballots/${batchId}/attest`);
    return response.data;
  },

  /**
   * Void (soft-delete) every paper ballot recorded in one batch — the
   * correction path for a mis-keyed tally.
   */
  async voidManualBallots(
    electionId: string,
    batchId: string,
    reason: string
  ): Promise<{ voided: number; message: string }> {
    const response = await api.post<{ voided: number; message: string }>(
      `/elections/${electionId}/manual-ballots/${batchId}/void`,
      { reason }
    );
    return response.data;
  },

  /**
   * Queue a reminder ballot email (fresh voting link) to eligible voters who
   * have not voted yet. The send runs on the server after this returns; follow
   * it with {@link waitForBallotSendJob}. Stamps reminder_sent_at server-side,
   * which also suppresses the automatic pre-close reminder. Answers 409 while
   * any ballot send or reminder for the election is still running.
   */
  async startReminderSendJob(
    electionId: string,
    payload?: { subject?: string; message?: string }
  ): Promise<BallotSendJob> {
    const response = await api.post<BallotSendJob>(`/elections/${electionId}/reminder-send-jobs`, payload ?? {});
    return response.data;
  },

  /**
   * Send a test ballot to the current user
   */
  async sendTestBallot(electionId: string): Promise<{ success: boolean; message: string }> {
    const response = await api.post<{ success: boolean; message: string }>(`/elections/${electionId}/send-test-ballot`);
    return response.data;
  },

  /**
   * Get full eligibility roster for an election (secretary view)
   */
  async getEligibilityRoster(electionId: string): Promise<EligibilityRoster> {
    const response = await api.get<EligibilityRoster>(`/elections/${electionId}/eligibility-roster`);
    return response.data;
  },

  /**
   * Send an election report email with results, ballot recipients, and skip reasons
   */
  async sendReport(electionId: string): Promise<ElectionReportResponse> {
    const response = await api.post<ElectionReportResponse>(`/elections/${electionId}/send-report`);
    return response.data;
  },

  /**
   * Prefill recipient list for the pre-meeting package modal
   * (mode: 'leadership' | 'eligible_voters'). The secretary edits the
   * list freely before sending.
   */
  async getPackageRecipients(electionId: string, mode: string): Promise<PackageRecipient[]> {
    const response = await api.get<{ recipients: PackageRecipient[] }>(`/elections/${electionId}/package-recipients`, {
      params: { mode },
    });
    return asArray(response.data?.recipients);
  },

  /**
   * Download the pre-meeting package PDF (no email sent).
   */
  async downloadPackagePdf(electionId: string, variant: PackageVariant): Promise<Blob> {
    const response = await api.get(`/elections/${electionId}/package-pdf`, {
      params: { variant },
      responseType: 'blob',
    });
    return response.data as Blob;
  },

  /**
   * Queue the pre-meeting package PDF to a secretary-edited email list, one
   * message per address. The send runs on the server after this returns;
   * follow it with {@link waitForBallotSendJob}, whose outcome names any
   * address the package could not be sent to. Answers 409 while another
   * package send for the election is running.
   */
  async startPackageSendJob(electionId: string, payload: PreMeetingPackageSend): Promise<BallotSendJob> {
    const response = await api.post<BallotSendJob>(`/elections/${electionId}/package-send-jobs`, payload);
    return response.data;
  },

  /**
   * Verify a vote receipt hash (public — no auth required). The receipt goes
   * in the POST body so it never lands in an access log or browser history;
   * the GET form with `?receipt=` is deprecated (ELEC-14).
   */
  async verifyReceipt(electionId: string, receipt: string): Promise<VoteReceiptResponse> {
    const response = await api.post<VoteReceiptResponse>(`/elections/${electionId}/verify-receipt`, { receipt });
    return response.data;
  },
};
