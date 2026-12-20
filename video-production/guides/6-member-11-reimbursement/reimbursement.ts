import type { Page } from '@playwright/test';

import { TEST_USER } from '../../../frontend/src/e2e/helpers';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * A member's reimbursement requests, mocked for 6-member-11-reimbursement and
 * short 8BY.
 *
 * The wire is camelCase (`schemas/reimbursement_request.py` sets
 * `alias_generator=to_camel`), except inside the type's JSON columns, which
 * are served in their stored snake_case shape (`non_preferred_only`, the gate
 * names), as `ReimbursementTypeResponse` types them `list[dict]` / `dict`.
 *
 * The mock follows the backend's own rules so the screens show what the real
 * API would answer:
 * - a draft's `missingDocuments` are the type's required documents with no
 *   file of that label, and a `non_preferred_only` one is asked for only when
 *   the vendor is off the preferred list (`missing_documents`);
 * - `gateResults` are worked out as `evaluate_gates` words them, and only on
 *   a draft; submitting copies them into `gateWarnings`;
 * - submit refuses a draft with a missing document or a `block` gate
 *   (`submit_request`), and otherwise moves it to `pending_approval`;
 * - `otherRequestsThisYear` is the member's other non-draft requests in the
 *   same budget year (`other_requests_this_year`).
 *
 * Every name, school, conference and amount is invented.
 */

const STAMP = '2026-12-01T15:00:00Z';

const YEARS = [
  { id: 'fy-2026', name: 'FY 2026', status: 'active', requestDeadline: null, requestsOpen: false, planningStage: null },
  { id: 'fy-2027', name: 'FY 2027', status: 'draft', requestDeadline: null, requestsOpen: false, planningStage: null },
];
const yearName = (id: string) => YEARS.find((y) => y.id === id)?.name ?? null;

export const PREFERRED = 'Riverside Community College EMT Program';

interface Gate {
  value: string;
  mode: 'block' | 'warn';
}

interface RequestType {
  id: string;
  name: string;
  description: string;
  costLines: { label: string; required: boolean }[];
  preferredVendors: string[];
  documents: { label: string; required: boolean; non_preferred_only: boolean }[];
  gates: { max_per_request?: Gate; max_per_member_per_year?: Gate };
  approvalChainName: string;
}

const TYPES: RequestType[] = [
  {
    id: 'rt-emt',
    name: 'EMT school',
    description: 'Tuition and books for an EMT-Basic course.',
    costLines: [
      { label: 'Tuition', required: true },
      { label: 'Books', required: false },
    ],
    preferredVendors: [PREFERRED],
    documents: [
      { label: 'Course outline', required: true, non_preferred_only: false },
      { label: 'Price comparison', required: true, non_preferred_only: true },
    ],
    gates: { max_per_request: { value: '1000.00', mode: 'warn' } },
    approvalChainName: 'Training requests',
  },
  {
    id: 'rt-conference',
    name: 'Conference',
    description: 'Registration for a fire service conference.',
    costLines: [],
    preferredVendors: [],
    documents: [{ label: 'Registration quote', required: true, non_preferred_only: false }],
    gates: { max_per_member_per_year: { value: '800.00', mode: 'block' } },
    approvalChainName: 'Training requests',
  },
];

const typeWire = (t: RequestType) => ({
  id: t.id,
  name: t.name,
  description: t.description,
  isActive: true,
  budgetCategoryId: 'cat-training',
  budgetCategoryName: 'Training',
  approvalChainId: 'chain-training',
  approvalChainName: t.approvalChainName,
  costLines: t.costLines,
  preferredVendors: t.preferredVendors,
  documents: t.documents,
  gates: t.gates,
  requestCount: 1,
  createdAt: STAMP,
  updatedAt: STAMP,
});

interface Attachment {
  id: string;
  label: string | null;
  fileName: string;
}

interface Request {
  id: string;
  requestNumber: string;
  requestTypeId: string;
  fiscalYearId: string;
  title: string;
  description: string | null;
  vendor: string | null;
  startDate: string | null;
  endDate: string | null;
  costLines: { label: string; amount: string }[];
  status: 'draft' | 'pending_approval' | 'approved' | 'denied' | 'cancelled';
  gateWarnings: { gate: string; mode: string; message: string }[];
  submittedAt: string | null;
  attachments: Attachment[];
  createdAt: string;
}

export const state = {
  requests: [
    {
      id: '3a4b5c6d-7e8f-4a1b-9c2d-3e4f5a6b7c8d',
      requestNumber: 'RR-2027-0001',
      requestTypeId: 'rt-conference',
      fiscalYearId: 'fy-2027',
      title: 'State fire conference, spring',
      description: null,
      vendor: 'Lakeshore Fire Conference',
      startDate: '2027-04-08',
      endDate: '2027-04-10',
      costLines: [{ label: 'Registration', amount: '450.00' }],
      status: 'approved',
      gateWarnings: [],
      submittedAt: '2026-11-20T16:00:00Z',
      attachments: [{ id: 'att-conf-1', label: 'Registration quote', fileName: 'lakeshore-quote.pdf' }],
      createdAt: '2026-11-19T16:00:00Z',
    },
    {
      id: '7b9c1d2e-3f4a-4b5c-8d6e-9f0a1b2c3d4e',
      requestNumber: 'RR-2027-0002',
      requestTypeId: 'rt-conference',
      fiscalYearId: 'fy-2027',
      title: 'Fire-rescue leadership summit',
      description: 'Three days of officer development sessions.',
      vendor: 'Harbor City Leadership Summit',
      startDate: '2027-09-14',
      endDate: '2027-09-16',
      costLines: [{ label: 'Registration', amount: '690.00' }],
      status: 'draft',
      gateWarnings: [],
      submittedAt: null,
      attachments: [{ id: 'att-conf-2', label: 'Registration quote', fileName: 'summit-quote.pdf' }],
      createdAt: '2026-12-10T16:00:00Z',
    },
  ] as Request[],
  created: [] as Record<string, unknown>[],
  uploads: [] as { label: string | null; fileName: string | null; size: number }[],
  submitted: [] as string[],
};

const money = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const total = (r: Request) => r.costLines.reduce((sum, line) => sum + Number(line.amount), 0);
const typeOf = (r: Request) => TYPES.find((t) => t.id === r.requestTypeId) ?? TYPES[0];
const preferred = (r: Request) => {
  const vendor = (r.vendor ?? '').trim().toLowerCase();
  return vendor !== '' && (typeOf(r)?.preferredVendors ?? []).some((v) => v.toLowerCase() === vendor);
};

function missingDocuments(r: Request): string[] {
  const have = new Set(r.attachments.map((a) => (a.label ?? '').trim().toLowerCase()));
  return (typeOf(r)?.documents ?? [])
    .filter((d) => d.required && !(d.non_preferred_only && preferred(r)))
    .filter((d) => !have.has(d.label.toLowerCase()))
    .map((d) => d.label);
}

/** `evaluate_gates`, for the two gates these types set. */
function gateResults(r: Request): { gate: string; mode: string; message: string }[] {
  const gates = typeOf(r)?.gates ?? {};
  const out: { gate: string; mode: string; message: string }[] = [];
  const asked = total(r);
  if (gates.max_per_request && asked > Number(gates.max_per_request.value)) {
    out.push({
      gate: 'max_per_request',
      mode: gates.max_per_request.mode,
      message: `One request of this type may ask for up to ${money(Number(gates.max_per_request.value))}; this one asks for ${money(asked)}.`,
    });
  }
  if (gates.max_per_member_per_year) {
    const others = state.requests
      .filter(
        (o) =>
          o.id !== r.id &&
          o.requestTypeId === r.requestTypeId &&
          o.fiscalYearId === r.fiscalYearId &&
          (o.status === 'pending_approval' || o.status === 'approved')
      )
      .reduce((sum, o) => sum + total(o), 0);
    const cap = Number(gates.max_per_member_per_year.value);
    if (others + asked > cap) {
      out.push({
        gate: 'max_per_member_per_year',
        mode: gates.max_per_member_per_year.mode,
        message: `A member may ask for up to ${money(cap)} of this type in a budget year; ${money(others)} is already requested or approved.`,
      });
    }
  }
  return out;
}

function wire(r: Request) {
  const type = typeOf(r);
  const draft = r.status === 'draft';
  const open = draft || r.status === 'pending_approval' || r.status === 'approved';
  return {
    id: r.id,
    organizationId: 'org-demo',
    requestNumber: r.requestNumber,
    requestTypeId: r.requestTypeId,
    requestTypeName: type?.name ?? null,
    fiscalYearId: r.fiscalYearId,
    fiscalYearName: yearName(r.fiscalYearId),
    requestedBy: TEST_USER.id,
    requesterName: 'Alex Tester',
    title: r.title,
    description: r.description,
    vendor: r.vendor,
    vendorIsPreferred: preferred(r),
    startDate: r.startDate,
    endDate: r.endDate,
    costLines: r.costLines,
    totalAmount: total(r).toFixed(2),
    status: r.status,
    gateWarnings: r.gateWarnings,
    submittedAt: r.submittedAt,
    approvedBy: r.status === 'approved' ? 'u-chief' : null,
    approvedAt: r.status === 'approved' ? '2026-11-24T15:00:00Z' : null,
    firstApprovedBy: null,
    firstApprovedAt: null,
    denialReason: null,
    createdAt: r.createdAt,
    updatedAt: r.createdAt,
    attachments: r.attachments.map((a) => ({
      id: a.id,
      label: a.label,
      documentId: `doc-${a.id}`,
      fileName: a.fileName,
      fileUrl: `/api/v1/finance/reimbursement-requests/${r.id}/documents/${a.id}`,
      uploadedBy: TEST_USER.id,
      createdAt: r.createdAt,
      forCompletion: false,
      canRemove: draft,
    })),
    missingDocuments: draft ? missingDocuments(r) : [],
    retiredCostLines: [],
    missingCostLines: [],
    gateResults: draft ? gateResults(r) : [],
    otherRequestsThisYear: state.requests
      .filter((o) => o.id !== r.id && o.fiscalYearId === r.fiscalYearId && o.status !== 'draft')
      .map((o) => ({
        id: o.id,
        requestNumber: o.requestNumber,
        requestTypeName: typeOf(o)?.name ?? null,
        title: o.title,
        totalAmount: total(o).toFixed(2),
        status: o.status,
        submittedAt: o.submittedAt,
      })),
    approvalSteps:
      r.status === 'pending_approval'
        ? [
            {
              id: `${r.id}-step-1`,
              chainId: 'chain-training',
              stepId: 'step-training-officer',
              entityType: 'reimbursement_request',
              entityId: r.id,
              status: 'pending',
              stepName: 'Training officer review',
              stepOrder: 1,
              assigneeLabel: 'Training Officer position',
              canAct: false,
              requiresOverride: false,
              createdAt: r.submittedAt ?? STAMP,
            },
          ]
        : [],
    awaitingSecondApproval: false,
    // The completion claim and payouts (#5464, #5465) are not filmed here, but
    // the detail page reads these lists unguarded, so they are sent empty.
    completionAnswers: [],
    completionClaimNumber: 0,
    completionQuestions: [],
    missingProof: [],
    payouts: [],
    canClaim: false,
    canVerify: false,
    canExtendDeadline: false,
    canAttach: draft || r.status === 'pending_approval',
    canEdit: draft,
    canSubmit: draft,
    canCancel: open,
  };
}

const ROUTE = {
  chainName: 'Training requests',
  manual: false,
  steps: [
    {
      name: 'Training officer review',
      stepOrder: 1,
      stepType: 'approval',
      assigneeLabel: 'Training Officer position',
      autoApproved: false,
    },
    {
      name: 'Chief approval',
      stepOrder: 2,
      stepType: 'approval',
      assigneeLabel: 'Fire Chief position',
      autoApproved: false,
    },
  ],
  secondApproverRequired: false,
};

/** The multipart body's `label` field and file name, read as the endpoint reads them. */
function readUpload(body: Buffer): { label: string | null; fileName: string | null } {
  const text = body.toString('latin1');
  const label = /name="label"\r\n\r\n([^\r]*)\r\n/.exec(text)?.[1] ?? null;
  const fileName = /name="file"; filename="([^"]*)"/.exec(text)?.[1] ?? null;
  return { label, fileName };
}

export async function mockReimbursements(page: Page): Promise<void> {
  await page.route('**/api/v1/finance/fiscal-years/options**', (route) => json(route, YEARS));
  await page.route('**/api/v1/finance/reimbursement-types**', (route) => json(route, TYPES.map(typeWire)));
  await page.route('**/api/v1/finance/reimbursement-requests**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const parts = url.pathname.split('/finance/reimbursement-requests')[1]?.split('/').filter(Boolean) ?? [];
    const method = request.method();
    const [id, action] = parts;

    if (!id) {
      if (method === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        state.created.push(body);
        const created: Request = {
          id: '5d2e8f4a-1c3b-4e7a-9f60-2b8d7c1e4a90',
          requestNumber: 'RR-2027-0003',
          requestTypeId: String(body.requestTypeId),
          fiscalYearId: String(body.fiscalYearId),
          title: String(body.title),
          description: typeof body.description === 'string' ? body.description : null,
          vendor: typeof body.vendor === 'string' ? body.vendor : null,
          startDate: typeof body.startDate === 'string' ? body.startDate : null,
          endDate: typeof body.endDate === 'string' ? body.endDate : null,
          costLines: (body.costLines as { label: string; amount: string }[]) ?? [],
          status: 'draft',
          gateWarnings: [],
          submittedAt: null,
          attachments: [],
          createdAt: new Date().toISOString(),
        };
        state.requests.unshift(created);
        return json(route, wire(created), 201);
      }
      const status = url.searchParams.get('status');
      return json(route, state.requests.filter((r) => !status || r.status === status).map(wire));
    }

    const found = state.requests.find((r) => r.id === id);
    if (!found) return json(route, { detail: 'Reimbursement request not found' }, 404);
    if (action === 'route-preview') return json(route, ROUTE);
    if (action === 'documents' && method === 'POST') {
      const { label, fileName } = readUpload(request.postDataBuffer() ?? Buffer.alloc(0));
      state.uploads.push({ label, fileName, size: request.postDataBuffer()?.length ?? 0 });
      found.attachments.push({ id: `att-${String(state.uploads.length)}`, label, fileName: fileName ?? 'file' });
      return json(route, wire(found));
    }
    if (action === 'submit' && method === 'POST') {
      state.submitted.push(found.id);
      const missing = missingDocuments(found);
      if (missing.length > 0) return json(route, { detail: `Attach ${missing.join(', ')} before submitting` }, 400);
      const results = gateResults(found);
      const blocked = results.find((g) => g.mode === 'block');
      if (blocked) return json(route, { detail: blocked.message }, 400);
      found.gateWarnings = results;
      found.status = 'pending_approval';
      found.submittedAt = new Date().toISOString();
      return json(route, wire(found));
    }
    return json(route, wire(found));
  });
}
