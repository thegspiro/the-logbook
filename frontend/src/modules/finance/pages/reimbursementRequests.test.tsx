/**
 * Reimbursement requests (owner decisions, 2026-12-16): the request form, the
 * request's own page and the type settings dialog.
 *
 * - A type that lists its cost lines gives the member exactly those rows, and
 *   only the rows they filled in are sent.
 * - Saving an edited draft sends every field the form owns, a cleared one as
 *   null, so the clear persists (CLAUDE.md pitfall #1).
 * - A draft says what still stops it being submitted, from the server's own
 *   checks, and does not offer a Submit that would be refused.
 * - The reviewer sees the member's other requests in the budget year.
 * - The type dialog sends each gate on as `{value, mode}` and each gate off as
 *   null, so turning one off clears it.
 * - An approved request takes the member's completion claim, with the
 *   type's answers and the server's list of proof still missing; the finance
 *   office verifies it or sends it back with a reason.
 * - An approved request lists its payout stages; the member raises an
 *   expense report for a stage paid to them and the finance office a check
 *   request for one paid to the vendor, each only where the server offers it.
 * - The type dialog sends its payout plan, and refuses shares that do not add
 *   up to 100%.
 * - The type settings page says when the dialog's chain and category lists
 *   failed to load, and holds editing until a retry loads them; a refusal
 *   (no finance.view) is the intended "None"/"Default" and says nothing.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { ConfirmProvider } from '@/contexts/ConfirmContext';
import type { ReimbursementRequestRecord, ReimbursementRequestTypeRecord } from '../types';

const api = vi.hoisted(() => ({
  listTypes: vi.fn(),
  createType: vi.fn(),
  updateType: vi.fn(),
  yearOptions: vi.fn(),
  listCategories: vi.fn(),
  listChains: vi.fn(),
  listRequests: vi.fn(),
  getRequest: vi.fn(),
  createRequest: vi.fn(),
  updateRequest: vi.fn(),
  submitRequest: vi.fn(),
  claimCompletion: vi.fn(),
  verifyCompletion: vi.fn(),
  returnCompletion: vi.fn(),
  extendDeadline: vi.fn(),
  recordRepayment: vi.fn(),
  payStageToMember: vi.fn(),
  payStageToVendor: vi.fn(),
  routePreview: vi.fn(),
  budgetOptions: vi.fn(),
  listCourses: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('../services/reimbursementApi', () => ({
  reimbursementTypeService: {
    list: (...args: unknown[]) => api.listTypes(...args) as unknown,
    create: (...args: unknown[]) => api.createType(...args) as unknown,
    update: (...args: unknown[]) => api.updateType(...args) as unknown,
    delete: vi.fn(),
  },
  reimbursementRequestService: {
    list: (...args: unknown[]) => api.listRequests(...args) as unknown,
    get: (...args: unknown[]) => api.getRequest(...args) as unknown,
    create: (...args: unknown[]) => api.createRequest(...args) as unknown,
    update: (...args: unknown[]) => api.updateRequest(...args) as unknown,
    submit: (...args: unknown[]) => api.submitRequest(...args) as unknown,
    routePreview: (...args: unknown[]) => api.routePreview(...args) as unknown,
    claimCompletion: (...args: unknown[]) => api.claimCompletion(...args) as unknown,
    verifyCompletion: (...args: unknown[]) => api.verifyCompletion(...args) as unknown,
    returnCompletion: (...args: unknown[]) => api.returnCompletion(...args) as unknown,
    extendDeadline: (...args: unknown[]) => api.extendDeadline(...args) as unknown,
    recordRepayment: (...args: unknown[]) => api.recordRepayment(...args) as unknown,
    payStageToMember: (...args: unknown[]) => api.payStageToMember(...args) as unknown,
    payStageToVendor: (...args: unknown[]) => api.payStageToVendor(...args) as unknown,
    cancel: vi.fn(),
    attach: vi.fn(),
    removeAttachment: vi.fn(),
    downloadAttachment: vi.fn(),
  },
}));

vi.mock('../services/api', () => ({
  fiscalYearService: { options: (...args: unknown[]) => api.yearOptions(...args) as unknown },
  budgetService: { options: (...args: unknown[]) => api.budgetOptions(...args) as unknown },
  budgetCategoryService: { list: (...args: unknown[]) => api.listCategories(...args) as unknown },
  approvalChainService: { routePreview: vi.fn(), list: (...args: unknown[]) => api.listChains(...args) as unknown },
  approvalService: { manualApprove: vi.fn(), manualDeny: vi.fn() },
}));

vi.mock('@/services/trainingServices', () => ({
  trainingService: { getCourses: (...args: unknown[]) => api.listCourses(...args) as unknown },
}));

vi.mock('react-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router')>();
  return { ...actual, useNavigate: () => api.navigate };
});

// The approval panels import the finance store, which subscribes to the auth
// store at import; nothing on these pages reads it.
vi.mock('../store/financeStore', () => ({
  useFinanceStore: (selector?: (s: Record<string, unknown>) => unknown) => (selector ? selector({}) : {}),
}));

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/hooks/useTimezone', () => ({ useTimezone: () => 'UTC' }));
const auth = vi.hoisted(() => ({ isActive: true }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (
    selector: (s: { checkPermission: (p: string) => boolean; user: { id: string; is_active: boolean } }) => unknown
  ) => selector({ checkPermission: (p) => p === 'finance.request', user: { id: 'u-alice', is_active: auth.isActive } }),
}));

import ReimbursementRequestFormPage from './ReimbursementRequestFormPage';
import ReimbursementRequestsPage from './ReimbursementRequestsPage';
import ReimbursementRequestDetailPage from './ReimbursementRequestDetailPage';
import ReimbursementTypesSettingsPage from './ReimbursementTypesSettingsPage';
import { ReimbursementTypeDialog } from '../components/ReimbursementTypeDialog';

const EMT: ReimbursementRequestTypeRecord = {
  id: 't-emt',
  name: 'EMT school',
  description: 'Tuition and books for an EMT course',
  isActive: true,
  budgetCategoryId: null,
  budgetCategoryName: null,
  approvalChainId: null,
  approvalChainName: null,
  costLines: [
    { label: 'Tuition', required: true },
    { label: 'Books', required: false },
  ],
  preferredVendors: ['County College'],
  documents: [{ label: 'Price comparison', required: true, non_preferred_only: true }],
  gates: {},
  completionQuestions: [],
  payoutStages: [],
  requestCount: 0,
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};

const request = (over: Partial<ReimbursementRequestRecord> = {}): ReimbursementRequestRecord => ({
  id: 'rr-1',
  organizationId: 'org-1',
  requestNumber: 'RR-2026-0004',
  requestTypeId: 't-emt',
  requestTypeName: 'EMT school',
  fiscalYearId: 'fy-1',
  fiscalYearName: 'FY 2026',
  requestedBy: 'u-alice',
  requesterName: 'Alice Test',
  title: 'EMT-Basic course',
  description: 'Spring term',
  vendor: 'Private Academy',
  vendorIsPreferred: false,
  startDate: '2027-02-01',
  endDate: '2027-05-30',
  costLines: [{ label: 'Tuition', amount: '1200.00' }],
  totalAmount: '1200.00',
  status: 'draft',
  gateWarnings: [],
  submittedAt: null,
  createdAt: '2026-12-10T00:00:00Z',
  updatedAt: '2026-12-10T00:00:00Z',
  attachments: [],
  missingDocuments: [],
  retiredCostLines: [],
  missingCostLines: [],
  gateResults: [],
  otherRequestsThisYear: [],
  approvalSteps: [],
  awaitingSecondApproval: false,
  completionAnswers: [],
  completionClaimNumber: 0,
  completionQuestions: [],
  missingProof: [],
  payouts: [],
  canClaim: false,
  canVerify: false,
  canExtendDeadline: false,
  completionPastDue: false,
  canAttach: true,
  canEdit: true,
  canSubmit: true,
  canCancel: true,
  ...over,
});

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmProvider>
        <Routes>
          <Route path="/finance/reimbursement-requests/new" element={<ReimbursementRequestFormPage />} />
          <Route path="/finance/reimbursement-requests/:id/edit" element={<ReimbursementRequestFormPage />} />
          <Route path="/finance/reimbursement-requests/:id" element={<ReimbursementRequestDetailPage />} />
        </Routes>
      </ConfirmProvider>
    </MemoryRouter>
  );

beforeEach(() => {
  auth.isActive = true;
  for (const mock of Object.values(api)) mock.mockReset();
  api.listTypes.mockResolvedValue([EMT]);
  api.listCourses.mockResolvedValue([]);
  api.yearOptions.mockResolvedValue([{ id: 'fy-1', name: 'FY 2026', status: 'active' }]);
  api.routePreview.mockResolvedValue({ manual: true, steps: [], secondApproverRequired: false });
  api.budgetOptions.mockResolvedValue([]);
});

describe('the request list', () => {
  it("does not leave another status's requests under a filter that failed to load", async () => {
    api.listRequests.mockResolvedValueOnce([request()]);
    api.listRequests.mockRejectedValueOnce(new Error('Network Error'));
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ReimbursementRequestsPage />
      </MemoryRouter>
    );
    expect(await screen.findByRole('link', { name: 'EMT-Basic course' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'EMT-Basic course' })).not.toBeInTheDocument();
  });
});

describe('the request form', () => {
  it('asks before Cancel throws away what was entered', async () => {
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/new');
    await user.type(await screen.findByLabelText(/Title/), 'Tower rescue');

    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(api.navigate).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(api.navigate).toHaveBeenCalledWith('/finance/reimbursement-requests'));
  });

  it('closes an untouched form at once', async () => {
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/new');
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.navigate).toHaveBeenCalledWith('/finance/reimbursement-requests');
  });

  it("gives the type's cost lines and sends only the ones filled in", async () => {
    api.createRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/new');

    await user.selectOptions(await screen.findByLabelText(/Request type/), 't-emt');
    await user.selectOptions(screen.getByLabelText(/Budget year/), 'fy-1');
    await user.type(screen.getByLabelText(/Title/), 'EMT-Basic course');
    expect(screen.getByText(/Choosing another asks for Price comparison/)).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Tuition/), '1200');
    expect(screen.getByLabelText(/^Books/)).toHaveValue('');
    expect(screen.getByText('Total $1,200.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() =>
      expect(api.createRequest).toHaveBeenCalledWith({
        requestTypeId: 't-emt',
        fiscalYearId: 'fy-1',
        title: 'EMT-Basic course',
        description: undefined,
        vendor: undefined,
        startDate: undefined,
        endDate: undefined,
        costLines: [{ label: 'Tuition', amount: '1200.00' }],
      })
    );
    expect(api.navigate).toHaveBeenCalledWith('/finance/reimbursement-requests/rr-1');
  });

  it('sends a cleared field as null when a draft is saved', async () => {
    api.getRequest.mockResolvedValue(request());
    api.updateRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    const vendor = await screen.findByLabelText(/Vendor or school/);
    expect(vendor).toHaveValue('Private Academy');
    await user.clear(vendor);
    await user.clear(screen.getByLabelText(/Why it is needed/));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() =>
      expect(api.updateRequest).toHaveBeenCalledWith('rr-1', {
        fiscalYearId: 'fy-1',
        budgetId: null,
        title: 'EMT-Basic course',
        description: null,
        vendor: null,
        startDate: '2027-02-01',
        endDate: '2027-05-30',
        costLines: [{ label: 'Tuition', amount: '1200.00' }],
      })
    );
  });

  it('keeps a saved cost the type no longer lists until the member removes it', async () => {
    api.getRequest.mockResolvedValue(
      request({
        costLines: [
          { label: 'Tuition', amount: '1200.00' },
          { label: 'Course materials', amount: '85.00' },
        ],
        totalAmount: '1285.00',
      })
    );
    api.updateRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    expect(await screen.findByLabelText('Course materials')).toHaveValue('85.00');
    expect(screen.getByText('Total $1,285.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText(/Remove the costs this request type no longer lists/)).toBeInTheDocument();
    expect(api.updateRequest).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Remove Course materials' }));
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.updateRequest).toHaveBeenCalledWith(
        'rr-1',
        expect.objectContaining({ costLines: [{ label: 'Tuition', amount: '1200.00' }] })
      )
    );
  });

  it('asks which line when the year has more than one for the type, and sends the choice', async () => {
    api.budgetOptions.mockResolvedValue([
      { id: 'b-north', label: 'Training (North)', amountRemaining: null, categoryActive: true },
      { id: 'b-south', label: 'Training (South)', amountRemaining: null, categoryActive: true },
    ]);
    api.createRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/new');

    await user.selectOptions(await screen.findByLabelText(/Request type/), 't-emt');
    await user.selectOptions(screen.getByLabelText(/Budget year/), 'fy-1');
    await user.selectOptions(await screen.findByLabelText(/Budget line/), 'b-south');
    await user.type(screen.getByLabelText(/Title/), 'EMT-Basic course');
    await user.type(screen.getByLabelText(/^Tuition/), '1200');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(api.budgetOptions).toHaveBeenCalledWith('fy-1', 't-emt');
    await waitFor(() =>
      expect(api.createRequest).toHaveBeenCalledWith(expect.objectContaining({ budgetId: 'b-south' }))
    );
  });

  it("clears the old year's line when the draft moves to another year", async () => {
    api.yearOptions.mockResolvedValue([
      { id: 'fy-1', name: 'FY 2026', status: 'active' },
      { id: 'fy-2', name: 'FY 2027', status: 'draft' },
    ]);
    api.budgetOptions.mockImplementation((year: string) =>
      Promise.resolve(
        year === 'fy-1'
          ? [
              { id: 'b-north', label: 'Training (North)', amountRemaining: null, categoryActive: true },
              { id: 'b-south', label: 'Training (South)', amountRemaining: null, categoryActive: true },
            ]
          : []
      )
    );
    api.getRequest.mockResolvedValue(request({ budgetId: 'b-north' }));
    api.updateRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    expect(await screen.findByLabelText(/Budget line/)).toHaveValue('b-north');
    await user.selectOptions(screen.getByLabelText(/Budget year/), 'fy-2');
    await waitFor(() => expect(screen.queryByLabelText(/Budget line/)).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() =>
      expect(api.updateRequest).toHaveBeenCalledWith(
        'rr-1',
        expect.objectContaining({ fiscalYearId: 'fy-2', budgetId: null })
      )
    );
  });

  it("keeps a draft's line through a save after its category is made inactive", async () => {
    api.budgetOptions.mockResolvedValue([
      { id: 'b-north', label: 'Training (North)', amountRemaining: null, categoryActive: false },
      { id: 'b-south', label: 'Training (South)', amountRemaining: null, categoryActive: true },
    ]);
    api.getRequest.mockResolvedValue(request({ budgetId: 'b-north' }));
    api.updateRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    expect(await screen.findByLabelText(/Budget line/)).toHaveValue('b-north');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    await waitFor(() =>
      expect(api.updateRequest).toHaveBeenCalledWith('rr-1', expect.objectContaining({ budgetId: 'b-north' }))
    );
  });

  it("shows a draft's only line when its category is made inactive, so it can be changed", async () => {
    api.budgetOptions.mockResolvedValue([
      { id: 'b-north', label: 'Training (North)', amountRemaining: null, categoryActive: false },
    ]);
    api.getRequest.mockResolvedValue(request({ budgetId: 'b-north' }));
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    expect(await screen.findByLabelText(/Budget line/)).toHaveValue('b-north');
    expect(screen.getByText(/no longer takes new charges/)).toBeInTheDocument();
  });

  it('asks nothing when the year has one line for the type', async () => {
    api.budgetOptions.mockResolvedValue([
      { id: 'b-only', label: 'Training', amountRemaining: null, categoryActive: true },
    ]);
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/new');

    await user.selectOptions(await screen.findByLabelText(/Request type/), 't-emt');
    await user.selectOptions(screen.getByLabelText(/Budget year/), 'fy-1');
    await waitFor(() => expect(api.budgetOptions).toHaveBeenCalledWith('fy-1', 't-emt'));
    expect(screen.queryByLabelText(/Budget line/)).not.toBeInTheDocument();
  });

  it('refuses an end date before the start date', async () => {
    api.getRequest.mockResolvedValue(request());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1/edit');

    const ends = await screen.findByLabelText(/Ends/);
    await user.clear(ends);
    await user.type(ends, '2027-01-15');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('The end date cannot be before the start date')).toBeInTheDocument();
    expect(api.updateRequest).not.toHaveBeenCalled();
  });
});

describe("the request's page", () => {
  it('says what stops a draft being submitted, and holds Submit back', async () => {
    api.getRequest.mockResolvedValue(
      request({
        missingDocuments: ['Price comparison'],
        gateResults: [
          { gate: 'max_per_request', mode: 'block', message: 'One request may ask for up to $1,000.00.' },
          { gate: 'allowed_statuses', mode: 'warn', message: 'This type is open to active members only.' },
        ],
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('Before this can be submitted:')).toBeInTheDocument();
    expect(screen.getByText('Attach Price comparison.')).toBeInTheDocument();
    expect(screen.getByText('One request may ask for up to $1,000.00.')).toBeInTheDocument();
    expect(screen.getByText('This type is open to active members only.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
  });

  it('names a required cost with no amount', async () => {
    api.getRequest.mockResolvedValue(request({ missingCostLines: ['Tuition'] }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('Edit the request to enter an amount for Tuition.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
  });

  it('names a saved cost the type no longer lists', async () => {
    api.getRequest.mockResolvedValue(request({ retiredCostLines: ['Books'] }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText('Edit the request to remove Books: this request type no longer lists it.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for Approval' })).toBeDisabled();
  });

  it('shows a draft the route it would take when submitted', async () => {
    api.getRequest.mockResolvedValue(request());
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByRole('heading', { name: 'Who will approve this' })).toBeInTheDocument();
    await waitFor(() => expect(api.routePreview).toHaveBeenCalledWith('rr-1'));
  });

  it('shows a suspended member their draft, with no route and nothing to change', async () => {
    // The server refuses a suspended member the route preview and every change
    // (owner decision 2026-12-18), so the page asks for neither.
    auth.isActive = false;
    api.getRequest.mockResolvedValue(request({ canEdit: false, canSubmit: false, canCancel: false }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('EMT-Basic course')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit for Approval' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Who will approve this' })).not.toBeInTheDocument();
  });

  it('holds Submit back until the member agrees to the service commitment, then sends the words', async () => {
    const terms = {
      months: 24,
      starts_from: 'last_payout' as const,
      start_question: null,
      text: 'I will stay 24 months or repay part of the cost.',
    };
    api.getRequest.mockResolvedValue(request({ serviceCommitment: terms }));
    api.submitRequest.mockResolvedValue(request({ status: 'pending_approval', canEdit: false, canSubmit: false }));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText(terms.text)).toBeInTheDocument();
    expect(screen.getByText('24 months from the day the last payment is made.')).toBeInTheDocument();
    const submit = screen.getByRole('button', { name: 'Submit for Approval' });
    expect(submit).toBeDisabled();
    expect(screen.getByText('Read the service commitment and tick that you agree to it.')).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'I agree to this service commitment.' }));
    await user.click(submit);

    await waitFor(() => expect(api.submitRequest).toHaveBeenCalledWith('rr-1', terms.text));
  });

  it('tells a finance manager that only the member can agree to the commitment', async () => {
    api.getRequest.mockResolvedValue(
      request({
        canSubmit: false,
        requesterName: 'Alice Member',
        serviceCommitment: { months: 12, starts_from: 'course_end', text: 'Stay a year.' },
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText('Only Alice Member can agree to this, so only they can submit the request.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'I agree to this service commitment.' })).not.toBeInTheDocument();
  });

  it('shows the commitment a submitted request agreed to, and when it runs', async () => {
    api.getRequest.mockResolvedValue(
      request({
        status: 'approved',
        canEdit: false,
        canSubmit: false,
        commitment: { months: 12, starts_from: 'course_end', text: 'Stay a year.' },
        commitmentAcceptedAt: '2026-01-02T15:00:00Z',
        commitmentStartsOn: '2026-04-30',
        commitmentEndsOn: '2027-04-30',
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('Stay a year.')).toBeInTheDocument();
    expect(screen.getByText(/Runs from Apr 30, 2026 to Apr 30, 2027/)).toBeInTheDocument();
  });

  it('submits a draft with nothing missing', async () => {
    api.getRequest.mockResolvedValue(request());
    api.submitRequest.mockResolvedValue(request({ status: 'pending_approval', canEdit: false, canSubmit: false }));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Submit for Approval' }));

    await waitFor(() => expect(api.submitRequest).toHaveBeenCalledWith('rr-1'));
    expect(await screen.findByText('Pending approval')).toBeInTheDocument();
  });

  it('says an approved request is held on its line', async () => {
    api.getRequest.mockResolvedValue(
      request({ status: 'approved', budgetId: 'b-1', budgetName: 'Training', budgetHold: 'held', canEdit: false })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('Training')).toBeInTheDocument();
    expect(screen.getByText('$1,200.00 is held on this line.')).toBeInTheDocument();
  });

  it('says what is still held once part of the request is paid', async () => {
    api.getRequest.mockResolvedValue(
      request({
        status: 'approved',
        budgetId: 'b-1',
        budgetName: 'Training',
        budgetHold: 'held',
        budgetAmountHeld: '720.00',
        canEdit: false,
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('$720.00 is held on this line.')).toBeInTheDocument();
  });

  it('says an approved request in a draft year is planned until the year starts', async () => {
    api.getRequest.mockResolvedValue(
      request({
        status: 'approved',
        fiscalYearName: 'FY 2027',
        budgetId: 'b-1',
        budgetName: 'Training',
        budgetHold: 'planned',
        canEdit: false,
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText('Planned for FY 2027: held on this line when that year starts.')
    ).toBeInTheDocument();
  });

  it("lists the member's other requests in the budget year", async () => {
    api.getRequest.mockResolvedValue(
      request({
        status: 'pending_approval',
        canEdit: false,
        canSubmit: false,
        otherRequestsThisYear: [
          {
            id: 'rr-0',
            requestNumber: 'RR-2026-0001',
            requestTypeName: 'Textbooks',
            title: 'Fire Officer I books',
            totalAmount: '140.00',
            status: 'approved',
            submittedAt: '2026-03-01T00:00:00Z',
          },
        ],
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    const panel = await screen.findByRole('region', { name: "Alice Test's other requests in FY 2026" });
    expect(within(panel).getByRole('link', { name: 'Fire Officer I books' })).toHaveAttribute(
      'href',
      '/finance/reimbursement-requests/rr-0'
    );
    expect(within(panel).getByText('$140.00')).toBeInTheDocument();
  });
});

describe('the completion claim', () => {
  const QUESTIONS = [
    { label: 'Passed the course', kind: 'yes_no' as const, required: true, proof_required: false },
    { label: 'NREMT certified', kind: 'date' as const, required: true, proof_required: true },
    { label: 'Attendance %', kind: 'number' as const, required: false, proof_required: false },
  ];
  const approved = (over: Partial<ReimbursementRequestRecord> = {}) =>
    request({
      status: 'approved',
      canEdit: false,
      canSubmit: false,
      completionQuestions: QUESTIONS,
      canClaim: true,
      ...over,
    });

  it('holds the claim back while proof is missing, naming it', async () => {
    api.getRequest.mockResolvedValue(approved({ missingProof: ['NREMT certified'] }));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.selectOptions(await screen.findByLabelText(/Passed the course/), 'yes');
    await user.type(screen.getByLabelText(/NREMT certified/), '2026-05-14');

    expect(screen.getByText('Attach proof for NREMT certified.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send completion claim' })).toBeDisabled();
    expect(
      within(screen.getByLabelText('What it is')).getByRole('option', { name: 'NREMT certified' })
    ).toBeInTheDocument();
  });

  it('sends every answer, a blank optional one as null', async () => {
    api.getRequest.mockResolvedValue(approved());
    api.claimCompletion.mockResolvedValue(
      approved({
        canClaim: false,
        completionState: 'claimed',
        completionAnswers: [
          { label: 'Passed the course', kind: 'yes_no', value: 'yes' },
          { label: 'NREMT certified', kind: 'date', value: '2026-05-14' },
          { label: 'Attendance %', kind: 'number', value: null },
        ],
      })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.selectOptions(await screen.findByLabelText(/Passed the course/), 'yes');
    await user.type(screen.getByLabelText(/NREMT certified/), '2026-05-14');
    await user.click(screen.getByRole('button', { name: 'Send completion claim' }));

    await waitFor(() =>
      expect(api.claimCompletion).toHaveBeenCalledWith('rr-1', [
        { label: 'Passed the course', value: 'yes' },
        { label: 'NREMT certified', value: '2026-05-14' },
        { label: 'Attendance %', value: null },
      ])
    );
    expect(await screen.findByText(/waiting for the finance office to verify it/)).toBeInTheDocument();
    expect(screen.getByText('Not answered')).toBeInTheDocument();
  });

  it('shows why the last claim was sent back, with its answers filled in again', async () => {
    api.getRequest.mockResolvedValue(
      approved({
        completionReturnReason: 'The certificate is unreadable',
        completionAnswers: [{ label: 'Passed the course', kind: 'yes_no', value: 'yes' }],
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('The certificate is unreadable')).toBeInTheDocument();
    expect(screen.getByLabelText(/Passed the course/)).toHaveValue('yes');
  });

  it('lets the finance office send a claim back with a reason', async () => {
    const claimed = approved({
      canClaim: false,
      canVerify: true,
      completionState: 'claimed',
      completionClaimNumber: 2,
      completionAnswers: [{ label: 'Passed the course', kind: 'yes_no', value: 'yes' }],
    });
    api.getRequest.mockResolvedValue(claimed);
    api.returnCompletion.mockResolvedValue(
      approved({ canClaim: false, completionReturnReason: 'Unreadable', completionState: null })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('Yes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Send back' }));
    await user.type(screen.getByLabelText(/What needs fixing/), 'Unreadable');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Send back' }));

    await waitFor(() => expect(api.returnCompletion).toHaveBeenCalledWith('rr-1', 'Unreadable', 2));
  });

  it('verifies a claim', async () => {
    api.getRequest.mockResolvedValue(
      approved({ canClaim: false, canVerify: true, completionState: 'claimed', completionClaimNumber: 3 })
    );
    api.verifyCompletion.mockResolvedValue(
      approved({ canClaim: false, completionState: 'verified', completionVerifiedAt: '2026-06-01T12:00:00Z' })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Verify claim' }));

    await waitFor(() => expect(api.verifyCompletion).toHaveBeenCalledWith('rr-1', 3));
    expect(await screen.findByText(/^Verified/)).toBeInTheDocument();
  });

  it('keeps the verified claim on show once the request is paid', async () => {
    api.getRequest.mockResolvedValue(
      approved({
        status: 'paid',
        canClaim: false,
        completionState: 'verified',
        completionVerifiedAt: '2026-06-01T12:00:00Z',
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText(/^Verified/)).toBeInTheDocument();
  });

  it('leaves a changed question blank rather than seeding it with an answer of another kind', async () => {
    api.getRequest.mockResolvedValue(
      approved({
        completionReturnReason: 'Give the date you certified',
        completionAnswers: [
          { label: 'Passed the course', kind: 'yes_no', value: 'yes' },
          { label: 'NREMT certified', kind: 'number', value: '12' },
        ],
      })
    );
    api.claimCompletion.mockResolvedValue(approved({ canClaim: false, completionState: 'claimed' }));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByLabelText(/NREMT certified/)).toHaveValue('');
    expect(screen.getByText('Answer NREMT certified.')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/NREMT certified/), '2026-05-14');
    await user.click(screen.getByRole('button', { name: 'Send completion claim' }));

    await waitFor(() =>
      expect(api.claimCompletion).toHaveBeenCalledWith('rr-1', [
        { label: 'Passed the course', value: 'yes' },
        { label: 'NREMT certified', value: '2026-05-14' },
        { label: 'Attendance %', value: null },
      ])
    );
  });

  it('shows a read-only viewer why the last claim was sent back', async () => {
    api.getRequest.mockResolvedValue(
      approved({ canClaim: false, completionReturnReason: 'The certificate is unreadable' })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByRole('heading', { name: 'Completion' })).toBeInTheDocument();
    expect(screen.getByText('The last claim was sent back:')).toBeInTheDocument();
    expect(screen.getByText('The certificate is unreadable')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send completion claim' })).not.toBeInTheDocument();
  });

  it('offers nothing to a viewer the server gives no action', async () => {
    api.getRequest.mockResolvedValue(approved({ canClaim: false }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('EMT-Basic course')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Completion' })).not.toBeInTheDocument();
  });
});

describe('the completion deadline', () => {
  const approved = (over: Partial<ReimbursementRequestRecord> = {}) =>
    request({
      status: 'approved',
      canEdit: false,
      canSubmit: false,
      canClaim: true,
      completionDueOn: '2027-08-28',
      ...over,
    });

  it('tells the member the last day to claim', async () => {
    api.getRequest.mockResolvedValue(approved());
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText('Send the completion claim by Aug 28, 2027, or the approval lapses.')
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Extend deadline' })).not.toBeInTheDocument();
  });

  it('says the claim can no longer be sent once the deadline has passed', async () => {
    api.getRequest.mockResolvedValue(approved({ canClaim: false, completionPastDue: true }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText(
        'The last day to send the completion claim was Aug 28, 2027. No claim can be sent now, and the approval will lapse unless the finance office extends the deadline.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/or the approval lapses/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send completion claim' })).not.toBeInTheDocument();
  });

  it('lets a finance manager extend a deadline that has passed', async () => {
    api.getRequest.mockResolvedValue(approved({ canClaim: false, completionPastDue: true, canExtendDeadline: true }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText(/The last day to send the completion claim was Aug 28, 2027/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Extend deadline' })).toBeInTheDocument();
  });

  it('drops the deadline once a claim has been sent', async () => {
    api.getRequest.mockResolvedValue(
      approved({ canClaim: false, completionState: 'claimed', completionClaimNumber: 1 })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByRole('heading', { name: 'Completion' })).toBeInTheDocument();
    expect(screen.queryByText(/or the approval lapses/)).not.toBeInTheDocument();
  });

  it('lets a finance manager extend it with a reason', async () => {
    api.getRequest.mockResolvedValue(approved({ canClaim: false, canExtendDeadline: true }));
    api.extendDeadline.mockResolvedValue(
      approved({
        canClaim: false,
        canExtendDeadline: true,
        completionDueOn: '2027-10-01',
        completionDueExtensionReason: 'Clinicals ran late',
      })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Extend deadline' }));
    await user.type(screen.getByLabelText(/New last day/), '2027-10-01');
    await user.type(screen.getByLabelText(/Reason/), 'Clinicals ran late');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Extend deadline' }));

    await waitFor(() => expect(api.extendDeadline).toHaveBeenCalledWith('rr-1', '2027-10-01', 'Clinicals ran late'));
    expect(
      await screen.findByText('Send the completion claim by Oct 1, 2027, or the approval lapses.')
    ).toBeInTheDocument();
  });

  it('shows the server refusing the date on the field', async () => {
    api.getRequest.mockResolvedValue(approved({ canClaim: false, canExtendDeadline: true }));
    api.extendDeadline.mockRejectedValue(new Error('The new deadline must be later than the current one'));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Extend deadline' }));
    await user.type(screen.getByLabelText(/New last day/), '2027-01-01');
    await user.type(screen.getByLabelText(/Reason/), 'Typo');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Extend deadline' }));

    expect(await screen.findByText('The new deadline must be later than the current one')).toBeInTheDocument();
  });

  it('says a lapsed request was released', async () => {
    api.getRequest.mockResolvedValue(
      request({ status: 'expired', canEdit: false, canSubmit: false, canCancel: false, completionDueOn: '2027-08-28' })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('This approval lapsed.')).toBeInTheDocument();
    expect(screen.getByText(/No completion claim was sent by Aug 28, 2027/)).toBeInTheDocument();
  });
});

describe('the training link', () => {
  it('says before approval which course approval will schedule', async () => {
    api.getRequest.mockResolvedValue(request({ status: 'pending_approval', trainingCourseName: 'EMT-Basic' }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText("Approval adds EMT-Basic to the member's training as scheduled.")
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See my training' })).not.toBeInTheDocument();
  });

  it('sends the member to their training page once the record is started', async () => {
    api.getRequest.mockResolvedValue(
      request({ status: 'approved', trainingRecordId: 'tr-1', trainingCourseName: 'EMT-Basic' })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText(/EMT-Basic, scheduled on the member's training record/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See my training' })).toHaveAttribute('href', '/training/my-training');
  });

  it('gives a reviewer no link to the member training page', async () => {
    api.getRequest.mockResolvedValue(
      request({
        status: 'approved',
        requestedBy: 'u-bob',
        trainingRecordId: 'tr-1',
        trainingCourseName: 'EMT-Basic',
      })
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText(/EMT-Basic, scheduled/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See my training' })).not.toBeInTheDocument();
  });

  it('shows nothing for a type that starts no training', async () => {
    api.getRequest.mockResolvedValue(request({ status: 'approved' }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(await screen.findByText('EMT-Basic course')).toBeInTheDocument();
    expect(screen.queryByText('Training')).not.toBeInTheDocument();
  });
});

describe('the repayment', () => {
  const left = (over: Partial<ReimbursementRequestRecord> = {}) =>
    request({
      status: 'member_left',
      canEdit: false,
      canSubmit: false,
      canCancel: false,
      commitment: { months: 12, starts_from: 'course_end', text: 'Stay a year.', repayment: 'prorated' },
      memberLeftOn: '2027-03-01',
      repaymentDue: '400.00',
      repaymentOutstanding: '400.00',
      repayments: [],
      canRecordRepayment: true,
      ...over,
    });

  it('says what the member owes and what the rule was', async () => {
    api.getRequest.mockResolvedValue(left({ canRecordRepayment: false }));
    renderAt('/finance/reimbursement-requests/rr-1');

    expect(
      await screen.findByText(
        /The member left on Mar 1, 2027, during the service commitment, and owed \$400\.00 back\. Still owed: \$400\.00\./
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Leaving before the months start repays everything paid so far; leaving during them repays the share of it for the whole months left.'
      )
    ).toBeInTheDocument();
    expect(screen.getByText('Closed: member left')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record a repayment' })).not.toBeInTheDocument();
  });

  it('records a repayment against the amount the page showed', async () => {
    api.getRequest.mockResolvedValue(left());
    api.recordRepayment.mockResolvedValue(
      left({
        repaymentOutstanding: '250.00',
        repayments: [
          {
            id: 'rp-1',
            kind: 'repaid',
            amount: '150.00',
            receivedOn: '2027-03-05',
            method: 'Check',
            reference: '4411',
            createdAt: '2027-03-05T15:00:00Z',
          },
        ],
      })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Record a repayment' }));
    await user.type(screen.getByLabelText(/Amount repaid/), '150');
    const received = screen.getByLabelText(/Received on/);
    await user.clear(received);
    await user.type(received, '2027-03-05');
    await user.type(screen.getByLabelText(/How it was paid/), 'Check');
    await user.type(screen.getByLabelText(/Reference/), '4411');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record repayment' }));

    await waitFor(() =>
      expect(api.recordRepayment).toHaveBeenCalledWith('rr-1', {
        kind: 'repaid',
        amount: '150.00',
        receivedOn: '2027-03-05',
        method: 'Check',
        reference: '4411',
        note: undefined,
        expectedOutstanding: '400.00',
      })
    );
    expect(await screen.findByText(/Still owed: \$250\.00/)).toBeInTheDocument();
    expect(screen.getByText('$150.00 repaid on Mar 5, 2027, Check (4411)')).toBeInTheDocument();
  });

  it('refuses more than is owed before asking the server', async () => {
    api.getRequest.mockResolvedValue(left());
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Record a repayment' }));
    await user.type(screen.getByLabelText(/Amount repaid/), '400.01');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record repayment' }));

    expect(await screen.findByText('Only $400.00 is owed; record no more than that.')).toBeInTheDocument();
    expect(api.recordRepayment).not.toHaveBeenCalled();
  });

  it('waives the rest only with a reason', async () => {
    api.getRequest.mockResolvedValue(left());
    api.recordRepayment.mockResolvedValue(
      left({ repaymentOutstanding: '0.00', repaymentSettledAt: '2027-03-06T12:00:00Z', canRecordRepayment: false })
    );
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Waive the rest' }));
    const waive = within(screen.getByRole('dialog')).getByRole('button', { name: 'Waive $400.00' });
    await user.click(waive);
    expect(await screen.findByText('Say why the rest is waived.')).toBeInTheDocument();
    expect(api.recordRepayment).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Reason/), 'Moved out of state for work');
    await user.click(waive);

    await waitFor(() =>
      expect(api.recordRepayment).toHaveBeenCalledWith('rr-1', {
        kind: 'waived',
        note: 'Moved out of state for work',
        expectedOutstanding: '400.00',
      })
    );
    expect(await screen.findByText(/Settled/)).toBeInTheDocument();
  });

  it('shows the server refusing a figure that has changed', async () => {
    api.getRequest.mockResolvedValue(left());
    api.recordRepayment.mockRejectedValue(new Error('What is owed has changed since you opened this request'));
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Record a repayment' }));
    await user.type(screen.getByLabelText(/Amount repaid/), '100');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Record repayment' }));

    expect(await screen.findByText('What is owed has changed since you opened this request')).toBeInTheDocument();
  });
});

describe('the payouts', () => {
  const stage = (over: Partial<ReimbursementRequestRecord['payouts'][number]> = {}) => ({
    position: 0,
    label: 'Deposit',
    amount: '480.00',
    after: 'approval' as const,
    payee: 'vendor' as const,
    paidAt: null,
    state: 'ready' as const,
    paymentKind: null,
    paymentId: null,
    paymentNumber: null,
    paymentStatus: null,
    canPayMember: false,
    canPayVendor: false,
    ...over,
  });
  const approved = (payouts: ReimbursementRequestRecord['payouts']) =>
    request({ status: 'approved', canEdit: false, canSubmit: false, payouts });

  it('lists each stage with where it stands, and links the record paying it', async () => {
    api.getRequest.mockResolvedValue(
      approved([
        stage({
          state: 'in_progress',
          paymentKind: 'check_request',
          paymentId: 'ck-1',
          paymentNumber: 'CK-2026-0002',
        }),
        stage({
          position: 1,
          label: 'Balance',
          amount: '720.00',
          after: 'completion',
          payee: 'member',
          state: 'awaiting_completion',
        }),
      ])
    );
    renderAt('/finance/reimbursement-requests/rr-1');

    const panel = await screen.findByRole('region', { name: 'Payouts' });
    expect(within(panel).getByText('Deposit')).toBeInTheDocument();
    expect(within(panel).getByText('Waits for the verified completion claim')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'CK-2026-0002' })).toHaveAttribute(
      'href',
      '/finance/check-requests/ck-1'
    );
    expect(within(panel).queryByRole('button')).not.toBeInTheDocument();
  });

  it("raises the member's expense report for a stage paid to them, and opens it", async () => {
    api.getRequest.mockResolvedValue(
      approved([stage({ position: 1, label: 'Balance', payee: 'member', canPayMember: true })])
    );
    api.payStageToMember.mockResolvedValue({ kind: 'expense_report', id: 'er-9', number: 'ER-2026-0009' });
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Claim this payment' }));

    await waitFor(() => expect(api.navigate).toHaveBeenCalledWith('/finance/expenses/er-9'));
    expect(api.payStageToMember).toHaveBeenCalledWith('rr-1', 1);
    expect(api.payStageToVendor).not.toHaveBeenCalled();
  });

  it('raises a check request to the vendor for the finance office, and opens it', async () => {
    api.getRequest.mockResolvedValue(approved([stage({ canPayVendor: true })]));
    api.payStageToVendor.mockResolvedValue({ kind: 'check_request', id: 'ck-3', number: 'CK-2026-0003' });
    const user = userEvent.setup();
    renderAt('/finance/reimbursement-requests/rr-1');

    await user.click(await screen.findByRole('button', { name: 'Pay the vendor by check' }));

    await waitFor(() => expect(api.navigate).toHaveBeenCalledWith('/finance/check-requests/ck-3'));
    expect(api.payStageToVendor).toHaveBeenCalledWith('rr-1', 0);
  });

  it('shows no payouts on a request that is not approved', async () => {
    api.getRequest.mockResolvedValue(request());
    renderAt('/finance/reimbursement-requests/rr-1');

    await screen.findByRole('heading', { name: /EMT-Basic course/ });
    expect(screen.queryByRole('region', { name: 'Payouts' })).not.toBeInTheDocument();
  });
});

describe('the type dialog', () => {
  it('sends the training course chosen, and None as null', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={EMT}
          categories={[]}
          chains={[]}
          courses={[{ id: 'c-emt', name: 'EMT-Basic' }]}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </ConfirmProvider>
    );

    const course = screen.getByLabelText('Training course');
    await user.selectOptions(course, 'c-emt');
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.updateType).toHaveBeenLastCalledWith('t-emt', expect.objectContaining({ trainingCourseId: 'c-emt' }));

    await user.selectOptions(course, '');
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(api.updateType).toHaveBeenLastCalledWith('t-emt', expect.objectContaining({ trainingCourseId: null }));
  });

  it('keeps a stored course that is no longer listed, and sends it back', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={{ ...EMT, trainingCourseId: 'c-old', trainingCourseName: 'EMT-Basic 2019' }}
          categories={[]}
          chains={[]}
          courses={[{ id: 'c-emt', name: 'EMT-Basic' }]}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </ConfirmProvider>
    );

    const course = screen.getByLabelText('Training course');
    expect(course).toHaveValue('c-old');
    expect(within(course).getByRole('option', { name: /EMT-Basic 2019 \(turned off/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith('t-emt', expect.objectContaining({ trainingCourseId: 'c-old' }));
  });

  it('sends the payout plan it lists, each share to two places', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={onSaved} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    await user.type(screen.getByLabelText('Stage 1'), 'Enrollment');
    const firstShare = screen.getByLabelText('Share of the total for stage 1, in percent');
    await user.clear(firstShare);
    await user.type(firstShare, '50');
    await user.selectOptions(screen.getByLabelText('When stage 1 is paid'), 'approval');
    await user.selectOptions(screen.getByLabelText('Who stage 1 pays'), 'vendor');
    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    await user.type(screen.getByLabelText('Stage 2'), 'Certification');
    await user.type(screen.getByLabelText('Share of the total for stage 2, in percent'), '50');
    await user.selectOptions(screen.getByLabelText('Who stage 2 pays'), 'member');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith(
      't-emt',
      expect.objectContaining({
        payoutStages: [
          { label: 'Enrollment', share: '50.00', after: 'approval', payee: 'vendor' },
          { label: 'Certification', share: '50.00', after: 'completion', payee: 'member' },
        ],
      })
    );
  });

  it('sends the completion deadline, and a cleared one as null', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={{ ...EMT, completionWindowDays: 60 }}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </ConfirmProvider>
    );

    const days = screen.getByLabelText(/Completion deadline/);
    expect(days).toHaveValue('60');
    await user.clear(days);
    await user.type(days, '90');
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.updateType).toHaveBeenLastCalledWith('t-emt', expect.objectContaining({ completionWindowDays: 90 }));

    await user.clear(days);
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(api.updateType).toHaveBeenLastCalledWith('t-emt', expect.objectContaining({ completionWindowDays: null }));
  });

  it('refuses a deadline out of range', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={vi.fn()} />
      </ConfirmProvider>
    );

    await user.type(screen.getByLabelText(/Completion deadline/), '0');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    expect(
      await screen.findByText('Enter a whole number of days from 1 to 730, or leave it blank.')
    ).toBeInTheDocument();
    expect(api.updateType.mock.calls[0]?.[1]).not.toHaveProperty('completionWindowDays');
  });

  it('refuses shares that do not add up to 100%', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={vi.fn()} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    await user.type(screen.getByLabelText('Stage 1'), 'Deposit');
    await user.click(screen.getByRole('button', { name: 'Add a stage' }));
    await user.type(screen.getByLabelText('Stage 2'), 'Balance');
    await user.type(screen.getByLabelText('Share of the total for stage 2, in percent'), '33.33');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    expect(await screen.findByText('The shares must add up to 100%.')).toBeInTheDocument();
    expect(api.updateType.mock.calls[0]?.[1]).not.toHaveProperty('payoutStages');
  });

  it('keeps a saved plan, and sends it back unchanged', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    const planned = {
      ...EMT,
      payoutStages: [
        { label: 'Deposit', share: '33.33', after: 'approval' as const, payee: 'vendor' as const },
        { label: 'Balance', share: '66.67', after: 'completion' as const, payee: 'either' as const },
      ],
    };
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={planned} categories={[]} chains={[]} onClose={vi.fn()} onSaved={onSaved} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith(
      't-emt',
      expect.objectContaining({ payoutStages: planned.payoutStages })
    );
  });

  it('sends the completion questions it lists', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={onSaved} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Add a question' }));
    await user.type(screen.getByLabelText('Question 1'), 'NREMT certified');
    await user.selectOptions(screen.getByLabelText('Answer for question 1'), 'date');
    await user.click(screen.getByRole('checkbox', { name: 'Proof' }));
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith(
      't-emt',
      expect.objectContaining({
        completionQuestions: [{ label: 'NREMT certified', kind: 'date', required: true, proofRequired: true }],
      })
    );
  });

  it('refuses a question asked twice', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={vi.fn()} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('button', { name: 'Add a question' }));
    await user.type(screen.getByLabelText('Question 1'), 'Passed');
    await user.click(screen.getByRole('button', { name: 'Add a question' }));
    await user.type(screen.getByLabelText('Question 2'), 'passed');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    expect(await screen.findByText('A question is asked twice.')).toBeInTheDocument();
    expect(api.updateType.mock.calls[0]?.[1]).not.toHaveProperty('completionQuestions');
  });

  it('sends a gate that is on with its mode, and one turned off as null', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={{ ...EMT, gates: { max_per_request: { value: '1500.00', mode: 'block' } } }}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </ConfirmProvider>
    );

    await user.click(screen.getByLabelText('Most one request may ask for'));
    await user.click(screen.getByLabelText('Months of membership before a member may ask'));
    await user.type(screen.getByLabelText('Number (months)'), '12');
    await user.selectOptions(screen.getByLabelText('When a request is over it'), 'warn');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith(
      't-emt',
      expect.objectContaining({
        gates: {
          allowedStatuses: null,
          minMembershipMonths: { value: 12, mode: 'warn' },
          maxPerRequest: null,
          maxPerMemberPerYear: null,
          maxRequestsPerYear: null,
        },
        documents: [{ label: 'Price comparison', required: true, nonPreferredOnly: true }],
      })
    );
  });

  it('saves the rest of an edit when the deadline is wrong, and keeps the deadline flagged', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const onPartlySaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={{ ...EMT, completionWindowDays: 60 }}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={onSaved}
          onPartlySaved={onPartlySaved}
        />
      </ConfirmProvider>
    );

    const name = screen.getByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, 'Paramedic school');
    const days = screen.getByLabelText(/Completion deadline/);
    await user.clear(days);
    await user.type(days, '0');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onPartlySaved).toHaveBeenCalledTimes(1));
    expect(api.updateType).toHaveBeenCalledTimes(1);
    const sent = api.updateType.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent.name).toBe('Paramedic school');
    expect(sent).not.toHaveProperty('completionWindowDays');
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a whole number of days from 1 to 730, or leave it blank.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/Saved, except the fields flagged above/);
  });

  it('keeps every stored gate when one gate is wrong, and saves the rest', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onPartlySaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={EMT}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onPartlySaved={onPartlySaved}
        />
      </ConfirmProvider>
    );

    await user.click(screen.getByLabelText('Most requests one member may file in a budget year'));
    await user.type(screen.getByLabelText(/Completion deadline/), '45');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onPartlySaved).toHaveBeenCalledTimes(1));
    const sent = api.updateType.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(sent).not.toHaveProperty('gates');
    expect(sent.completionWindowDays).toBe(45);
    expect(screen.getByText('Enter a whole number from 1 to 100.')).toBeInTheDocument();
  });

  it('flags a field the server refuses on an edit, and saves the rest', async () => {
    api.updateType
      .mockRejectedValueOnce({
        response: {
          status: 422,
          data: { detail: [{ loc: ['body', 'completionWindowDays'], msg: 'Too long for this type' }] },
        },
      })
      .mockResolvedValueOnce(EMT);
    const onPartlySaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={EMT}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={vi.fn()}
          onPartlySaved={onPartlySaved}
        />
      </ConfirmProvider>
    );

    await user.type(screen.getByLabelText(/Completion deadline/), '45');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onPartlySaved).toHaveBeenCalledTimes(1));
    expect(api.updateType).toHaveBeenCalledTimes(2);
    expect(api.updateType.mock.calls[1]?.[1]).not.toHaveProperty('completionWindowDays');
    expect(screen.getByText('Too long for this type.')).toBeInTheDocument();
  });

  it('sends a service commitment, and refuses one counted from a question the type does not ask', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={onSaved} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('checkbox', { name: 'Ask for a service commitment' }));
    await user.type(screen.getByLabelText('Months'), '24');
    await user.type(screen.getByLabelText('What the member agrees to'), 'Stay two years.');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith(
      't-emt',
      expect.objectContaining({
        serviceCommitment: {
          months: 24,
          startsFrom: 'last_payout',
          startQuestion: null,
          text: 'Stay two years.',
          repayment: 'full',
          tiers: null,
        },
      })
    );

    await user.selectOptions(screen.getByLabelText('Counted from'), 'certification');
    await user.click(screen.getByRole('button', { name: 'Save type' }));
    expect(await screen.findByText('Choose the date question whose answer starts the commitment.')).toBeInTheDocument();
  });

  it('sends repayment tiers, and refuses tiers out of order', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog existing={EMT} categories={[]} chains={[]} onClose={vi.fn()} onSaved={onSaved} />
      </ConfirmProvider>
    );

    await user.click(screen.getByRole('checkbox', { name: 'Ask for a service commitment' }));
    await user.type(screen.getByLabelText('Months'), '24');
    await user.type(screen.getByLabelText('What the member agrees to'), 'Stay two years.');
    await user.selectOptions(screen.getByLabelText('If they leave during the months, they repay'), 'tiers');
    const months = () => screen.getAllByLabelText('Leaving before the end of month');
    const percents = () => screen.getAllByLabelText('repays');
    await user.type(months()[0] ?? document.body, '12');
    await user.type(percents()[0] ?? document.body, '100');
    await user.click(screen.getByRole('button', { name: 'Add a tier' }));
    await user.type(months()[1] ?? document.body, '12');
    await user.type(percents()[1] ?? document.body, '50');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    expect(await screen.findByText('Each repayment tier must end later than the one before it.')).toBeInTheDocument();
    // An edit saves the rest and leaves the refused field out.
    expect(api.updateType.mock.calls[0]?.[1]).not.toHaveProperty('serviceCommitment');

    await user.clear(months()[1] ?? document.body);
    await user.type(months()[1] ?? document.body, '24');
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(api.updateType).toHaveBeenCalledTimes(2));
    expect(api.updateType).toHaveBeenLastCalledWith(
      't-emt',
      expect.objectContaining({
        serviceCommitment: expect.objectContaining({
          repayment: 'tiers',
          tiers: [
            { throughMonth: 12, percent: '100.00' },
            { throughMonth: 24, percent: '50.00' },
          ],
        }) as unknown,
      })
    );
  });

  it('turns a stored commitment off as null', async () => {
    api.updateType.mockResolvedValue(EMT);
    const onSaved = vi.fn();
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog
          existing={{ ...EMT, serviceCommitment: { months: 12, starts_from: 'course_end', text: 'Stay a year.' } }}
          categories={[]}
          chains={[]}
          onClose={vi.fn()}
          onSaved={onSaved}
        />
      </ConfirmProvider>
    );

    expect(screen.getByLabelText('Months')).toHaveValue('12');
    await user.click(screen.getByRole('checkbox', { name: 'Ask for a service commitment' }));
    await user.click(screen.getByRole('button', { name: 'Save type' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.updateType).toHaveBeenCalledWith('t-emt', expect.objectContaining({ serviceCommitment: null }));
  });

  it('refuses a gate with no number', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ReimbursementTypeDialog categories={[]} chains={[]} onClose={vi.fn()} onSaved={vi.fn()} />
      </ConfirmProvider>
    );

    await user.type(screen.getByLabelText(/^Name/), 'Conference');
    await user.click(screen.getByLabelText('Most requests one member may file in a budget year'));
    await user.click(screen.getByRole('button', { name: 'Add type' }));

    expect(await screen.findByText('Enter a whole number from 1 to 100.')).toBeInTheDocument();
    expect(api.createType).not.toHaveBeenCalled();
  });
});

describe('the type settings page', () => {
  const renderPage = () =>
    render(
      <ConfirmProvider>
        <MemoryRouter>
          <ReimbursementTypesSettingsPage />
        </MemoryRouter>
      </ConfirmProvider>
    );

  beforeEach(() => {
    api.listTypes.mockReset();
    api.listTypes.mockResolvedValue([EMT]);
    api.listCategories.mockReset();
    api.listCategories.mockResolvedValue([]);
    api.listChains.mockReset();
    api.listChains.mockResolvedValue([]);
  });

  it('lists the training course a type starts', async () => {
    api.listTypes.mockResolvedValue([{ ...EMT, trainingCourseId: 'c-emt', trainingCourseName: 'EMT-Basic' }]);
    renderPage();
    expect(await screen.findByText('EMT-Basic')).toBeInTheDocument();
    expect(screen.getByText('Starts training:')).toBeInTheDocument();
    expect(api.listCourses).toHaveBeenCalledWith(true);
  });

  it('still allows editing when the training courses cannot be loaded', async () => {
    api.listCourses.mockRejectedValue(Object.assign(new Error('Forbidden'), { response: { status: 403 } }));
    const user = userEvent.setup();
    renderPage();

    const edit = await screen.findByRole('button', { name: 'Edit EMT school' });
    await waitFor(() => expect(edit).toBeEnabled());
    await user.click(edit);

    expect(
      await screen.findByText('The training courses could not be loaded, so none can be chosen now.')
    ).toBeInTheDocument();
  });

  it('counts one month of membership as one month', async () => {
    api.listTypes.mockResolvedValue([{ ...EMT, gates: { min_membership_months: { value: 1, mode: 'block' } } }]);
    renderPage();
    expect(await screen.findByText(/After 1 month of membership/)).toBeInTheDocument();
  });

  it("says when the dialog's choices could not be loaded, and holds editing until a retry loads them", async () => {
    api.listChains.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    const user = userEvent.setup();
    renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/approval chains and budget categories could not be loaded/i);
    expect(screen.getByRole('button', { name: 'Add type' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit EMT school' })).toBeDisabled();

    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add type' })).toBeEnabled());
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
  });

  it('holds Add type and Edit while a retry is still loading the lists', async () => {
    api.listChains.mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK' }));
    let release: (chains: unknown[]) => void = () => undefined;
    const user = userEvent.setup();
    renderPage();

    const alert = await screen.findByRole('alert');
    api.listChains.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Add type' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Edit EMT school' })).toBeDisabled();

    release([]);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add type' })).toBeEnabled());
    expect(screen.getByRole('button', { name: 'Edit EMT school' })).toBeEnabled();
  });

  it('offers None and Default without a warning when the manager may not read the lists', async () => {
    const forbidden = Object.assign(new Error('Forbidden'), {
      isAxiosError: true,
      response: { status: 403, data: { detail: 'Forbidden' } },
    });
    api.listCategories.mockRejectedValueOnce(forbidden);
    api.listChains.mockRejectedValueOnce(forbidden);
    renderPage();

    await screen.findByText('EMT school');
    await waitFor(() => expect(api.listChains).toHaveBeenCalled());
    expect(screen.queryByText(/could not be loaded/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add type' })).toBeEnabled();
  });
});
