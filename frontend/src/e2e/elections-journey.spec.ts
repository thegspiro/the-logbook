import { expect, test, type Page, type Route } from '@playwright/test';
import type { BallotLookupResponse } from '../types/election';
import { json, mockApi } from './helpers';

test('a voter opens an email ballot, reviews their choices and receives a receipt', async ({ page }) => {
  const token = '0123456789abcdef0123456789abcdef';
  const title = 'Cedar Valley Membership Vote';
  const ballot: BallotLookupResponse = {
    election: {
      id: 'membership-election',
      title,
      election_type: 'membership',
      start_date: new Date(Date.now() - 86_400_000).toISOString(),
      end_date: new Date(Date.now() + 86_400_000).toISOString(),
      status: 'open',
      allow_write_ins: false,
      voting_method: 'simple_majority',
      max_votes_per_position: 1,
      ballot_items: [
        {
          id: 'admit-jordan',
          type: 'membership_approval',
          title: 'Admit Jordan Hill',
          vote_type: 'approval',
          eligible_voter_types: ['all'],
        },
        {
          id: 'admit-robin',
          type: 'membership_approval',
          title: 'Admit Robin King',
          vote_type: 'approval',
          eligible_voter_types: ['all'],
        },
      ],
    },
    candidates: [],
  };
  const link = `/ballot#token=${token}`;
  const receipt = 'ad7e8e306e498a4aebd777b421a77d423c560094e565e35e08233104188e391f';
  let casts = 0;

  const openEmailLink = async (voter: Page) => {
    await voter.route('**/ballot-email', (route) =>
      route.fulfill({ contentType: 'text/html', body: `<a href="${link}">Vote Now</a>` })
    );
    await voter.goto('/ballot-email');
    await voter.getByRole('link', { name: 'Vote Now' }).click();
  };

  const lookup = (route: Route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ token });
    return route.fulfill(casts ? json({ detail: 'This ballot has already been fully submitted' }, 400) : json(ballot));
  };
  await mockApi(page);
  await page.route('**/api/v1/elections/ballot/lookup', lookup);
  await page.route('**/api/v1/elections/ballot/vote/bulk', (route) => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({
      token,
      votes: [
        { ballot_item_id: 'admit-jordan', choice: 'approve' },
        { ballot_item_id: 'admit-robin', choice: 'deny' },
      ],
    });
    casts += 1;
    return route.fulfill(
      json({ success: true, votes_cast: 2, abstentions: 0, message: 'Vote recorded', receipt_hashes: [receipt] })
    );
  });

  await openEmailLink(page);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page).toHaveURL(/\/ballot$/);
  const submit = page.getByRole('button', { name: 'Submit Ballot' });
  const jordan = page.getByRole('group', { name: 'Voting options for Admit Jordan Hill' });
  const robin = page.getByRole('group', { name: 'Voting options for Admit Robin King' });
  await jordan.getByRole('radio', { name: 'Approve', exact: true }).check();
  await expect(submit).toBeDisabled();
  await robin.getByRole('radio', { name: 'Deny', exact: true }).check();
  await submit.click();

  const confirm = page.getByRole('dialog', { name: 'Confirm Your Ballot' });
  await expect(confirm).toContainText('Admit Jordan Hill');
  await expect(confirm).toContainText('Approve');
  await expect(confirm).toContainText('Admit Robin King');
  await expect(confirm).toContainText('Deny');
  expect(casts).toBe(0);
  await confirm.getByRole('button', { name: 'Cast Ballot' }).click();
  await expect(page.getByRole('heading', { name: 'Ballot Submitted' })).toBeVisible();
  await expect(page.getByText(receipt, { exact: true })).toBeVisible();

  const reopened = await page.context().newPage();
  await mockApi(reopened);
  await reopened.route('**/api/v1/elections/ballot/lookup', lookup);
  await openEmailLink(reopened);
  await expect(reopened.getByRole('heading', { name: "You've already voted" })).toBeVisible();
  await expect(reopened.getByRole('button', { name: 'Submit Ballot' })).toBeHidden();
  expect(casts).toBe(1);
});
