import React from 'react';
import type { MemberVotingEligibility, MyElectionEligibility } from '../../types/election';
import type { MemberQualification, MemberSupervisor, ServiceHistory } from '../../types/user';
import { WAIT_STATE_LABELS } from '../../modules/elections/eligibilityRules';
import { formatServiceSpan, spanBetween } from '../../utils/serviceLength';

const DIFFERS = 'Differs by meeting';

/** One answer when every meeting gives the same one. */
const sameOrDiffers = (answers: string[]): string | null => {
  const first = answers[0];
  if (first === undefined) return null;
  return answers.every((answer) => answer === first) ? first : DIFFERS;
};

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div>
    <p className="text-theme-text-muted text-xs font-medium uppercase">{label}</p>
    <p className="text-theme-text-primary mt-1 text-sm break-words">{children}</p>
  </div>
);

interface MembershipFactsProps {
  /** Each is null until its own section has read it, or when this viewer has no such section. */
  serviceHistory: ServiceHistory | null;
  supervisor: MemberSupervisor | null;
  qualifications: MemberQualification[];
  ownEligibility: MyElectionEligibility | null;
  votingWait: MemberVotingEligibility | null;
  /** YYYY-MM-DD in the department's timezone. */
  today: string;
}

/** The short answers whose full sections sit under the other tabs. */
export const MembershipFacts: React.FC<MembershipFactsProps> = ({
  serviceHistory,
  supervisor,
  qualifications,
  ownEligibility,
  votingWait,
  today,
}) => {
  const inForce = qualifications.filter((qualification) => qualification.in_force).map((q) => q.label);
  // The member's own verdict counts attendance as well as the wait, so it
  // answers "can vote"; an officer is told only where the wait stands.
  const canVote = ownEligibility && sameOrDiffers(ownEligibility.kinds.map((kind) => (kind.eligible ? 'Yes' : 'No')));
  const wait = votingWait && sameOrDiffers(votingWait.outcomes.map((outcome) => WAIT_STATE_LABELS[outcome.state]));

  return (
    <>
      {serviceHistory?.effective_service_start && (
        <Fact label="Credited service">
          {formatServiceSpan(spanBetween(serviceHistory.effective_service_start, today))}
        </Fact>
      )}
      {supervisor?.current?.supervisor_name && <Fact label="Reports to">{supervisor.current.supervisor_name}</Fact>}
      {inForce.length > 0 && <Fact label="Qualified for">{inForce.join(', ')}</Fact>}
      {canVote ? <Fact label="Can vote">{canVote}</Fact> : wait && <Fact label="Voting wait">{wait}</Fact>}
    </>
  );
};

export default MembershipFacts;
