/**
 * What the tier editor says about settings it cannot make true.
 *
 * Two of this screen's controls are honest about a gap rather than pretending
 * there is none, and one line of its copy describes a schedule it does not
 * control. All three were review findings, and all three are the same failure:
 * a screen that states something the system does not do.
 */
import { describe, it, expect, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { renderWithRouter } from '../../test/utils';
import MembershipTiersSection from './MembershipTiersSection';
import type { MembershipTier } from '../../types/user';

const tier = (overrides: Partial<MembershipTier> = {}): MembershipTier => ({
  id: 'active',
  name: 'Active Member',
  years_required: 1,
  sort_order: 0,
  benefits: {},
  ...overrides,
});

const onSetRejoinServiceCredit = vi.fn();
const onUpdateBenefits = vi.fn();
const onUpdateTier = vi.fn();

const renderSection = (tiers: MembershipTier[], extra: { canExcuseDues?: boolean } = {}) =>
  renderWithRouter(
    <MembershipTiersSection
      tiers={tiers}
      autoAdvance
      rejoinServiceCredit="continue"
      loading={false}
      saving={false}
      dirty={false}
      memberCount={() => 0}
      onSetAutoAdvance={vi.fn()}
      onSetRejoinServiceCredit={onSetRejoinServiceCredit}
      onUpdateTier={onUpdateTier}
      onUpdateBenefits={onUpdateBenefits}
      onAddTier={vi.fn()}
      onRemoveTier={vi.fn()}
      onMoveTier={vi.fn()}
      onSave={vi.fn()}
      onReset={vi.fn()}
      {...extra}
    />
  );

/** Open one tier's rights panel, where the benefit controls live. */
const openRights = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Show details' }));
};

describe('the advancement cadence', () => {
  it('describes the monthly schedule the task actually runs on', async () => {
    // `membership_tier_advance` is registered with cron `0 8 1 * *`. Saying
    // "nightly" would leave a member on the wrong tier — and so with the wrong
    // voting and training treatment — for up to a month after their
    // anniversary, with the screen insisting it had already happened.
    renderSection([tier()]);

    expect(screen.getByText(/on the first of each month/i)).toBeInTheDocument();
    expect(screen.queryByText(/nightly/i)).not.toBeInTheDocument();
  });
});

describe('office eligibility', () => {
  it('says what clearing it does, now that elections enforce it', async () => {
    // TIER-OFFICE: nominations, acceptances and officer-added candidates read
    // `can_hold_office`, so the "not yet enforced" warning is gone.
    const user = userEvent.setup();
    renderSection([tier()]);
    await openRights(user);

    expect(screen.queryByText(/not yet enforced/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/cannot be nominated, accept a nomination or be added as a candidate/i)
    ).toBeInTheDocument();
  });

  it('still lets the value be recorded', async () => {
    const user = userEvent.setup();
    renderSection([tier()]);
    await openRights(user);

    expect(screen.getByRole('checkbox', { name: /can hold elected office/i })).toBeEnabled();
  });
});

describe('selective training exemptions', () => {
  it('names the requirement types a partly-exempt tier still skips', async () => {
    // `TrainingService.get_training_report` honours `training_exempt_types` on
    // its own, so a tier with `training_exempt: false` and a non-empty list is
    // not fully graded — while the checkbox above reads unchecked.
    const user = userEvent.setup();
    renderSection([
      tier({
        benefits: { training_exempt: false, training_exempt_types: ['continuing_education'] },
      }),
    ]);
    await openRights(user);

    expect(screen.getByText(/still counted as met for this tier/i)).toBeInTheDocument();
    expect(screen.getByText('continuing_education')).toBeInTheDocument();
  });

  it('says nothing when the tier has no selective exemptions', async () => {
    const user = userEvent.setup();
    renderSection([tier({ benefits: { training_exempt: false, training_exempt_types: [] } })]);
    await openRights(user);

    expect(screen.queryByText(/still counted as met for this tier/i)).not.toBeInTheDocument();
  });

  it('says nothing when the tier is fully exempt, which the checkbox already shows', async () => {
    const user = userEvent.setup();
    renderSection([
      tier({
        benefits: { training_exempt: true, training_exempt_types: ['continuing_education'] },
      }),
    ]);
    await openRights(user);

    expect(screen.queryByText(/still counted as met for this tier/i)).not.toBeInTheDocument();
  });
});

describe('how a tier is reached', () => {
  it('lets the department have an officer confirm each member', async () => {
    onUpdateTier.mockReset();
    const user = userEvent.setup();
    renderSection([tier()]);
    await openRights(user);

    const box = screen.getByRole('checkbox', { name: /^an officer confirms each member/i });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(onUpdateTier).toHaveBeenCalledWith('active', { requires_confirmation: true });
  });
});

describe('excusing a tier from dues', () => {
  it('reports the choice', async () => {
    onUpdateBenefits.mockReset();
    const user = userEvent.setup();
    renderSection([tier()]);
    await openRights(user);

    const box = screen.getByRole('checkbox', { name: /^no dues/i });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(onUpdateBenefits).toHaveBeenCalledWith('active', { dues_exempt: true });
  });
});

describe('excusing a tier from dues without managing finances', () => {
  it('shows the setting, locked, with who can change it', async () => {
    const user = userEvent.setup();
    renderSection([tier({ benefits: { dues_exempt: true } })], { canExcuseDues: false });
    await openRights(user);

    const box = screen.getByRole('checkbox', { name: /^no dues.*takes the manage finances permission/i });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
  });

  it('locks who reaches a tier that pays no dues, and no other', async () => {
    const user = userEvent.setup();
    renderSection(
      [tier({ name: 'Life', benefits: { dues_exempt: true } }), tier({ id: 'senior', name: 'Senior', benefits: {} })],
      { canExcuseDues: false }
    );

    const [life, senior] = screen.getAllByRole('spinbutton', { name: 'Years of service' });
    expect(life).toBeDisabled();
    expect(life).toHaveAccessibleDescription(/takes the manage finances permission/i);
    expect(senior).toBeEnabled();

    const [showLife] = screen.getAllByRole('button', { name: 'Show details' });
    await user.click(showLife as HTMLElement);
    expect(screen.getByRole('checkbox', { name: /^an officer confirms each member/i })).toBeDisabled();
  });

  it('keeps a tier that pays no dues, and lets any other empty tier go', () => {
    renderSection(
      [tier({ name: 'Life', benefits: { dues_exempt: true } }), tier({ id: 'senior', name: 'Senior', benefits: {} })],
      { canExcuseDues: false }
    );

    const remove = screen.getByRole('button', { name: 'Remove Life' });
    expect(remove).toBeDisabled();
    expect(remove).toHaveAttribute('title', expect.stringContaining('Manage finances'));
    expect(screen.getByRole('button', { name: 'Remove Senior' })).toBeEnabled();
  });
});

describe('limiting the training exemption to members who do not ride', () => {
  const limit = () => screen.queryByRole('checkbox', { name: /only members who don't ride/i });

  it('reports the choice for a tier that excuses training', async () => {
    onUpdateBenefits.mockReset();
    const user = userEvent.setup();
    const exempt = tier({ benefits: { training_exempt: true } });
    renderSection([exempt]);
    await openRights(user);

    expect(limit()).not.toBeChecked();
    await user.click(limit() as HTMLElement);
    expect(onUpdateBenefits).toHaveBeenCalledWith(exempt.id, { training_exempt_non_riding_only: true });
  });

  it('is offered for a partial exemption, which it also narrows', async () => {
    const user = userEvent.setup();
    renderSection([
      tier({
        benefits: { training_exempt_types: ['continuing_education'], training_exempt_non_riding_only: true },
      }),
    ]);
    await openRights(user);

    expect(limit()).toBeChecked();
  });

  it('is not offered for a tier with no exemption to limit', async () => {
    const user = userEvent.setup();
    renderSection([tier({ benefits: { training_exempt: false } })]);
    await openRights(user);

    expect(limit()).not.toBeInTheDocument();
  });
});

describe('the rejoin default', () => {
  it('shows the department choice and reports a change', async () => {
    const user = userEvent.setup();
    onSetRejoinServiceCredit.mockReset();
    renderSection([tier()]);

    const group = screen.getByRole('group', { name: 'When a former member rejoins' });
    expect(within(group).getByRole('radio', { name: /Continue prior service/ })).toBeChecked();

    await user.click(within(group).getByRole('radio', { name: /Restart at zero/ }));

    expect(onSetRejoinServiceCredit).toHaveBeenCalledWith('restart');
  });
});

describe('"Counts as" on a department tier', () => {
  it('is offered on a custom rung and reports the chosen status', async () => {
    const user = userEvent.setup();
    const onUpdateTier = vi.fn();
    renderWithRouter(
      <MembershipTiersSection
        tiers={[tier(), tier({ id: 'senior', name: 'Senior Member', years_required: 10, sort_order: 1 })]}
        autoAdvance
        rejoinServiceCredit="continue"
        loading={false}
        saving={false}
        dirty={false}
        memberCount={() => 0}
        onSetAutoAdvance={vi.fn()}
        onSetRejoinServiceCredit={vi.fn()}
        onUpdateTier={onUpdateTier}
        onUpdateBenefits={vi.fn()}
        onAddTier={vi.fn()}
        onRemoveTier={vi.fn()}
        onMoveTier={vi.fn()}
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    );

    // The shipped "active" rung *is* the regular status and gets no control;
    // a rung with no "Counts as" stored shows the empty choice.
    expect(screen.queryByLabelText('Counts as', { selector: '#ranks-as-active' })).not.toBeInTheDocument();
    const countsAs = screen.getByLabelText('Counts as', { selector: '#ranks-as-senior' });
    expect(countsAs).toHaveValue('');

    await user.selectOptions(countsAs, 'regular');
    expect(onUpdateTier).toHaveBeenCalledWith('senior', { ranks_as: 'regular' });
  });

  it('clears back to nothing', async () => {
    const user = userEvent.setup();
    const onUpdateTier = vi.fn();
    renderWithRouter(
      <MembershipTiersSection
        tiers={[tier({ id: 'senior', name: 'Senior Member', ranks_as: 'regular' })]}
        autoAdvance
        rejoinServiceCredit="continue"
        loading={false}
        saving={false}
        dirty={false}
        memberCount={() => 0}
        onSetAutoAdvance={vi.fn()}
        onSetRejoinServiceCredit={vi.fn()}
        onUpdateTier={onUpdateTier}
        onUpdateBenefits={vi.fn()}
        onAddTier={vi.fn()}
        onRemoveTier={vi.fn()}
        onMoveTier={vi.fn()}
        onSave={vi.fn()}
        onReset={vi.fn()}
      />
    );
    const countsAs = screen.getByLabelText('Counts as', { selector: '#ranks-as-senior' });
    expect(countsAs).toHaveValue('regular');
    await user.selectOptions(countsAs, '');
    expect(onUpdateTier).toHaveBeenCalledWith('senior', { ranks_as: null });
  });

  it('explains what the years field sets', () => {
    renderSection([tier()]);
    expect(screen.getByText(/credited years to reach this tier/i)).toBeInTheDocument();
  });
});

// Voting and the meeting-attendance threshold left the tier controls on
// 2026-11-13 for Election Settings' per-member-type rows; the warning box kept
// saying the ladder decides who votes, and listed both among a tier's settings.
describe('the bylaws warning', () => {
  it('names what a tier still decides and sends voting to Election Settings', () => {
    renderSection([tier()]);

    expect(screen.getByText(/check this ladder against your bylaws/i)).toBeInTheDocument();
    expect(screen.queryByText(/decides who votes/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/attendance threshold to vote/i)).not.toBeInTheDocument();
    expect(
      screen.getByText(/may hold office and whether they are graded for training.*election settings/i)
    ).toBeInTheDocument();
  });
});

describe('what it takes to reach a tier', () => {
  it('asks for hours and calls, and sends nothing for an emptied box', async () => {
    const user = userEvent.setup();
    renderSection([tier({ hours_required: 5 })]);
    await openRights(user);

    await user.type(screen.getByLabelText('Total calls'), '9');
    expect(onUpdateTier).toHaveBeenLastCalledWith('active', { calls_required: 9 });
    await user.clear(screen.getByLabelText('Total hours'));
    // Null, not a missing key: an omitted field would leave the old number.
    expect(onUpdateTier).toHaveBeenLastCalledWith('active', { hours_required: null });
  });

  it('offers all or any only once there is more than the years', async () => {
    const user = userEvent.setup();
    const { unmount } = renderSection([tier({ years_required: 10 })]);
    await openRights(user);
    expect(screen.queryByLabelText('A member needs')).not.toBeInTheDocument();
    expect(screen.getByText('Reached with 10 years of service.')).toBeInTheDocument();
    unmount();

    renderSection([tier({ years_required: 10, hours_required: 5000, criteria_match: 'any' })]);
    await openRights(user);
    expect(screen.getByText('Reached with 10 years of service or 5,000 hours.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('A member needs'), 'All of these');
    expect(onUpdateTier).toHaveBeenLastCalledWith('active', { criteria_match: 'all' });
  });

  it('is locked on a no-dues tier for somebody who does not manage finances', async () => {
    const user = userEvent.setup();
    renderSection([tier({ benefits: { dues_exempt: true }, hours_required: 10 })], { canExcuseDues: false });
    await openRights(user);
    expect(screen.getByLabelText('Total hours')).toBeDisabled();
    expect(screen.getByLabelText('A member needs')).toBeDisabled();
    expect(screen.getByLabelText('Total hours')).toHaveAccessibleDescription(
      /Changing this takes the Manage finances permission/
    );
  });
});
