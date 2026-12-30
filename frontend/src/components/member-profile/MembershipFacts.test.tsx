import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { MemberVotingEligibility, MyElectionEligibility } from '../../types/election';
import type { MemberQualification, ServiceHistory } from '../../types/user';
import { MembershipFacts } from './MembershipFacts';

const own = (...eligible: boolean[]) =>
  ({ kinds: eligible.map((e) => ({ eligible: e })) }) as Partial<MyElectionEligibility> as MyElectionEligibility;
const wait = (...states: string[]) =>
  ({ outcomes: states.map((state) => ({ state })) }) as Partial<MemberVotingEligibility> as MemberVotingEligibility;

const facts = (over: Partial<React.ComponentProps<typeof MembershipFacts>>) =>
  render(
    <MembershipFacts
      serviceHistory={null}
      supervisor={null}
      qualifications={[]}
      ownEligibility={null}
      votingWait={null}
      today="2026-12-29"
      {...over}
    />
  );

describe('MembershipFacts', () => {
  it('says nothing until a section has answered', () => {
    expect(facts({}).container).toBeEmptyDOMElement();
  });

  it('gives the credited service and only the qualifications in force', () => {
    facts({
      serviceHistory: { effective_service_start: '2023-12-29' } as Partial<ServiceHistory> as ServiceHistory,
      qualifications: [
        { label: 'EMT', in_force: true },
        { label: 'Paramedic', in_force: false },
      ] as Partial<MemberQualification>[] as MemberQualification[],
    });
    expect(screen.getByText('3 years')).toBeInTheDocument();
    expect(screen.getByText('EMT')).toBeInTheDocument();
  });

  it.each([
    [own(true, true), 'Yes'],
    [own(false, false), 'No'],
    [own(true, false), 'Differs by meeting'],
  ])('answers whether the member can vote', (ownEligibility, answer) => {
    facts({ ownEligibility });
    expect(screen.getByText('Can vote')).toBeInTheDocument();
    expect(screen.getByText(answer)).toBeInTheDocument();
  });

  // An officer's read covers the wait and not attendance, so it never says "can vote".
  it('tells an officer only where the wait stands', () => {
    facts({ votingWait: wait('eligible', 'eligible') });
    expect(screen.getByText('Voting wait')).toBeInTheDocument();
    expect(screen.getByText('Wait over')).toBeInTheDocument();
    expect(screen.queryByText('Can vote')).not.toBeInTheDocument();
  });
});
