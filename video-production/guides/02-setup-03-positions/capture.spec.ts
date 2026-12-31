import {
  expect,
  test,
  type Page,
  type Request,
  type Route,
} from "@playwright/test";

import { TEST_USER, mockApi } from "../../../frontend/src/e2e/helpers";
import {
  SCALE,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
} from "../../lib/recorder";
import { json } from "../10-pipelines-01-progress/pipeline";

/**
 * First-Time Setup, Chapter 5 — "Ranks, Tiers & Positions", on a landscape
 * tablet.
 *
 * Oakville Fire Department (Fire Department, Central time) has finished the
 * first four steps, and Dana Whitfield, the System Owner created in
 * 02-setup-01-organization, is signed in. The wizard keeps its draft in the
 * `onboarding-storage` localStorage entry and its session in sessionStorage, so
 * both are written off camera the way the earlier steps would have left them,
 * with the four modules the module step turns on by default (Member Management,
 * Events, Documents and Custom Forms).
 *
 * The signed-in account is only loaded by the administrator step or by a
 * protected page, and the rank editor reads it (reordering needs
 * `settings.manage`; the ladder names the rung the owner stands on). A reload
 * straight into /onboarding/positions would show neither, so the capture opens
 * an unmatched path inside the signed-in layout, which loads the account, and
 * then moves to the step with a client-side navigation, as Continue on the
 * module step does.
 *
 * Followed as the app runs it, not as the script first wrote it:
 * - It is step 5 of 12 (config/steps.ts), not step 4.
 * - The ladder ships as Probationary 0, Active Member 1, Senior Member 10 and
 *   Life Member 20 (MembershipTierSettings); its per-stage rights are office
 *   and training only, voting being Election Settings' per-member-type rules.
 *   The warning box above the ladder still says it "decides who votes", so the
 *   camera stays on the stage controls.
 * - A fire department is seeded eight ranks, EMT among them (DEFAULT_RANKS and
 *   is_seeded_for); EMS only drops Firefighter and calls Engineer
 *   "Driver / Operator".
 * - Built-in ranks carry default permissions of their own (OPERATIONAL_RANKS),
 *   which the step's own notice says; only a rank the department adds reads
 *   "No default permissions".
 * - Every position the agency has starts selected (39 for a fire department),
 *   unticking one removes it, and the permission rows are limited to the
 *   modules the department turned on.
 * - The Lieutenant already manages Training and Scheduling, so the example
 *   change is Manage on Events instead.
 *
 * The tier save, the rank rename, add, reorder and seat writes, and the
 * positions save are asserted by body. Any onboarding request this capture does
 * not expect answers 404 and fails the run at the end. Every name is invented
 * and every email is at example.com.
 */

const SCREEN = { width: 1180, height: 820 };

const DEPARTMENT = "Oakville Fire Department";
const SESSION = "onboarding-session-video";
const CSRF = "csrf-video";
const ORG_ID = "org-1";
const ENABLED_MODULES = ["members", "events", "documents", "forms"];

const OWNER = {
  id: "owner-1",
  first: "Dana",
  last: "Whitfield",
  username: "dwhitfield",
  email: "dana.whitfield@example.com",
};

// ── Membership ladder: MembershipTierSettings' defaults, as created with the org ──

const benefits = (overrides: Record<string, unknown> = {}) => ({
  training_exempt: false,
  training_exempt_types: [],
  voting_eligible: true,
  voting_requires_meeting_attendance: false,
  voting_min_attendance_pct: 0,
  voting_attendance_period_months: 12,
  can_hold_office: true,
  custom_benefits: {},
  ...overrides,
});

interface TierConfig {
  auto_advance: boolean;
  rejoin_service_credit: string;
  tiers: Record<string, unknown>[];
}

const SHIPPED_LADDER: TierConfig = {
  auto_advance: true,
  rejoin_service_credit: "continue",
  tiers: [
    {
      id: "probationary",
      name: "Probationary",
      years_required: 0,
      sort_order: 0,
      benefits: benefits({ voting_eligible: false, can_hold_office: false }),
      ranks_as: null,
    },
    {
      id: "active",
      name: "Active Member",
      years_required: 1,
      sort_order: 1,
      benefits: benefits({
        voting_requires_meeting_attendance: true,
        voting_min_attendance_pct: 50,
      }),
      ranks_as: null,
    },
    {
      id: "senior",
      name: "Senior Member",
      years_required: 10,
      sort_order: 2,
      benefits: benefits(),
      ranks_as: "regular",
    },
    {
      id: "life",
      name: "Life Member",
      years_required: 20,
      sort_order: 3,
      benefits: benefits({ training_exempt: true, training_exempt_non_riding_only: true }),
      requires_confirmation: true,
      ranks_as: null,
    },
  ],
};

// The System Owner is the only member, on the column default `active`.
const MEMBER_COUNTS = { probationary: 0, active: 1, senior: 0, life: 0 };

// ── Rank ladder: DEFAULT_RANKS for a fire department ──

const CHIEF_SEATS = [
  "officer",
  "driver",
  "firefighter",
  "ems",
  "captain",
  "lieutenant",
  "probationary",
  "volunteer",
  "other",
];

interface Rank {
  id: string;
  organization_id: string;
  rank_code: string;
  display_name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  eligible_positions: string[] | null;
  default_permission_count: number;
  is_built_in: boolean;
  created_at: string;
  updated_at: string;
}

const STAMP = "2026-12-01T15:00:00Z";
const rankId = (n: number) => `5b0c7e1a-3d42-4f6e-9a1b-00000000000${n}`;

/** Counts are len(OPERATIONAL_RANKS[code]["default_permissions"]). */
const rank = (
  n: number,
  code: string,
  name: string,
  seats: string[],
  count: number,
): Rank => ({
  id: rankId(n),
  organization_id: ORG_ID,
  rank_code: code,
  display_name: name,
  description: null,
  sort_order: n,
  is_active: true,
  eligible_positions: seats,
  default_permission_count: count,
  is_built_in: true,
  created_at: STAMP,
  updated_at: STAMP,
});

const NEW_RANK_ID = "5b0c7e1a-3d42-4f6e-9a1b-000000000008";

interface State {
  arrived: boolean;
  tiers: TierConfig;
  tierSaves: Record<string, unknown>[];
  ranks: Rank[];
  rankPatches: { id: string; body: Record<string, unknown> }[];
  rankCreates: Record<string, unknown>[];
  reorders: { id: string; sort_order: number }[][];
  positions: {
    body: Record<string, unknown>;
    session: string | undefined;
    csrf: string | undefined;
  } | null;
  unexpected: string[];
}

const state: State = {
  arrived: false,
  tiers: structuredClone(SHIPPED_LADDER),
  tierSaves: [],
  ranks: [
    rank(0, "fire_chief", "Chief", CHIEF_SEATS, 114),
    rank(1, "deputy_chief", "Deputy Chief", CHIEF_SEATS, 91),
    rank(2, "assistant_chief", "Assistant Chief", CHIEF_SEATS, 84),
    rank(
      3,
      "captain",
      "Captain",
      ["captain", "officer", "driver", "firefighter", "ems", "lieutenant"],
      49,
    ),
    rank(
      4,
      "lieutenant",
      "Lieutenant",
      ["lieutenant", "officer", "driver", "firefighter", "ems"],
      42,
    ),
    rank(5, "engineer", "Engineer", ["driver", "firefighter", "ems"], 19),
    rank(6, "firefighter", "Firefighter", ["firefighter", "ems"], 16),
    rank(7, "emt", "EMT", ["ems", "firefighter"], 16),
  ],
  rankPatches: [],
  rankCreates: [],
  reorders: [],
  positions: null,
  unexpected: [],
};

const sortedRanks = () =>
  [...state.ranks].sort((a, b) => a.sort_order - b.sort_order);

function onboarding(route: Route, request: Request) {
  const endpoint = new URL(request.url()).pathname.replace(
    "/api/v1/onboarding/",
    "",
  );
  switch (`${request.method()} ${endpoint}`) {
    case "GET status":
      return json(route, {
        needs_onboarding: true,
        is_completed: false,
        current_step: 4,
        total_steps: 12,
        steps_completed: { admin_user: { completed: true } },
        organization_name: DEPARTMENT,
      });
    case "POST session/positions": {
      const body = request.postDataJSON() as {
        positions: { id: string; name: string; is_custom?: boolean }[];
      };
      const headers = request.headers();
      state.positions = {
        body,
        session: headers["x-session-id"],
        csrf: headers["x-csrf-token"],
      };
      const created = body.positions
        .filter((p) => p.is_custom)
        .map((p) => p.name);
      const updated = body.positions
        .filter((p) => !p.is_custom)
        .map((p) => p.name);
      const removed = body.positions.some(
        (p) => p.id === "meeting_hall_coordinator",
      )
        ? []
        : ["Meeting Hall Coordinator"];
      return json(route, {
        success: true,
        message: "Positions configured successfully",
        created,
        updated,
        removed,
        retained: [],
        total_positions: body.positions.length,
      });
    }
    default:
      if (state.arrived)
        state.unexpected.push(`${request.method()} ${endpoint}`);
      return json(route, { detail: `Not in this guide: ${endpoint}` }, 404);
  }
}

function tierConfig(route: Route, request: Request) {
  if (request.method() === "PUT") {
    const body = request.postDataJSON() as TierConfig;
    state.tierSaves.push(body as unknown as Record<string, unknown>);
    state.tiers = structuredClone(body);
    return json(route, body);
  }
  return json(route, {
    ...state.tiers,
    is_saved: true,
    member_counts: MEMBER_COUNTS,
  });
}

function ranks(route: Route, request: Request) {
  const path = new URL(request.url()).pathname.replace(
    /^.*\/api\/v1\/operational-ranks/,
    "",
  );
  const method = request.method();
  if (method === "GET" && path === "") return json(route, sortedRanks());
  if (method === "GET" && path === "/validate")
    return json(route, { issues: [], total: 0 });
  if (method === "POST" && path === "") {
    const body = request.postDataJSON() as {
      rank_code: string;
      display_name: string;
      sort_order: number;
    };
    state.rankCreates.push(body);
    const created: Rank = {
      ...rank(8, body.rank_code, body.display_name, [], 0),
      id: NEW_RANK_ID,
      sort_order: body.sort_order,
      is_built_in: false,
    };
    state.ranks.push(created);
    return json(route, created, 201);
  }
  if (method === "POST" && path === "/reorder") {
    const body = request.postDataJSON() as {
      ranks: { id: string; sort_order: number }[];
    };
    state.reorders.push(body.ranks);
    for (const item of body.ranks) {
      const found = state.ranks.find((r) => r.id === item.id);
      if (found) found.sort_order = item.sort_order;
    }
    return json(route, sortedRanks());
  }
  if (method === "PATCH") {
    const id = path.replace(/^\//, "");
    const body = request.postDataJSON() as Partial<Rank>;
    state.rankPatches.push({ id, body: body as Record<string, unknown> });
    const found = state.ranks.find((r) => r.id === id);
    if (!found) return json(route, { detail: "Rank not found" }, 404);
    Object.assign(found, body, { updated_at: STAMP });
    return json(route, found);
  }
  if (state.arrived)
    state.unexpected.push(`${method} operational-ranks${path}`);
  return json(route, { detail: "Not in this guide" }, 404);
}

async function mockSetup(page: Page) {
  // The E2E fixtures first, for everything the signed-in layout reads in
  // passing; the routes below are registered later, so they win where they
  // overlap.
  await mockApi(page);
  await page.route("**/api/v1/onboarding/**", (route) =>
    onboarding(route, route.request()),
  );
  await page.route("**/api/v1/users/membership-tiers/config", (route) =>
    tierConfig(route, route.request()),
  );
  await page.route("**/api/v1/operational-ranks**", (route) =>
    ranks(route, route.request()),
  );
  // Nothing stored yet, so the seat picker offers the built-in seats only.
  await page.route("**/api/v1/scheduling/shift-settings", (route) =>
    json(route, { settings: {}, stored: false }),
  );
  await page.route("**/api/v1/auth/me", (route) =>
    json(route, {
      ...TEST_USER,
      id: OWNER.id,
      organization_id: ORG_ID,
      username: OWNER.username,
      email: OWNER.email,
      first_name: OWNER.first,
      last_name: OWNER.last,
      // register_user leaves the System Owner on the column default.
      membership_type: "active",
      rank: null,
      permissions: ["*"],
    }),
  );
}

/** The plain round logo 02-setup-01-organization uploaded, as the data URL the draft keeps. */
async function drawLogo(page: Page): Promise<string> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const g = canvas.getContext("2d");
    if (!g) return "";
    g.fillStyle = "#991b1b";
    g.beginPath();
    g.arc(128, 128, 120, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#ffffff";
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 100, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "#ffffff";
    g.font = "bold 64px sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("OFD", 128, 132);
    return canvas.toDataURL("image/png");
  });
  if (!url) throw new Error("could not draw the logo");
  return url;
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test("capture 02-setup-03-positions", async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on("request", (r) => {
      if (r.url().includes("/api/v1/"))
        console.log("REQ", r.method(), r.url().replace(/^.*?\/api\/v1/, ""));
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.log("CONSOLE", m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await mockSetup(page);

  // Off camera: leave the draft and the session as steps 1 to 4 would have.
  await page.goto("/privacy");
  const logo = await drawLogo(page);
  await page.evaluate(
    ({ department, logoData, owner, modules, session, csrf }) => {
      localStorage.setItem("has_session", "1");
      localStorage.setItem(
        "onboarding-storage",
        JSON.stringify({
          state: {
            departmentName: department,
            organizationType: "fire_department",
            logoData,
            systemOwnerFirstName: owner.first,
            systemOwnerLastName: owner.last,
            systemOwnerEmail: owner.email,
            positionsConfig: null,
            reconciledSeededSlugs: [],
            selectedModules: modules,
            moduleStatuses: Object.fromEntries(
              modules.map((id) => [id, "enabled"]),
            ),
          },
          version: 0,
        }),
      );
      sessionStorage.setItem("onboarding_session_id", session);
      sessionStorage.setItem("onboarding_csrf_token", csrf);
    },
    {
      department: DEPARTMENT,
      logoData: logo,
      owner: OWNER,
      modules: ENABLED_MODULES,
      session: SESSION,
      csrf: CSRF,
    },
  );
  // A protected page loads the signed-in account; then on to the step.
  const me = page.waitForResponse("**/api/v1/auth/me");
  await page.goto("/setup-resume");
  await me;
  await page.getByRole("heading", { level: 1 }).first().waitFor();
  state.arrived = true;
  await page.evaluate(() => {
    window.history.pushState(null, "", "/onboarding/positions");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });

  const main = page.getByRole("main");
  await main
    .getByRole("heading", { name: "Set Up Ranks & Positions" })
    .waitFor();
  const ladder = main
    .locator("div.card")
    .filter({
      has: page.getByRole("heading", { name: "Your Membership Ladder" }),
    });
  const rankLadder = main
    .locator("div.card")
    .filter({ has: page.getByRole("heading", { name: "Your Rank Ladder" }) });
  await ladder.locator("#name-probationary").waitFor();
  await rankLadder.getByText("(fire_chief)", { exact: true }).waitFor();
  await settle(page);
  await page.waitForTimeout(800);

  const retype = async (field: string, text: string) => {
    const input = page.locator(field);
    await tap(page, input);
    await input.press("ControlOrMeta+a");
    await input.pressSequentially(text, { delay: 55 });
  };
  const rankRow = (code: string) =>
    rankLadder
      .locator("div.group")
      .filter({ has: page.getByText(`(${code})`, { exact: true }) });
  const positionCard = (name: string) =>
    main
      .locator("div.card")
      .filter({
        has: page.getByRole("button", {
          name: new RegExp(`^${name} - click to`),
        }),
      });
  const selectedCount = main.locator("span.text-2xl.font-bold");

  await recordShots(page, "02-setup-03-positions", async (shot) => {
    await shot("intro", async () => {
      await expect(
        main.getByText("Step 5 of 12: Ranks & Positions"),
      ).toBeAttached();
      await expect(
        main.getByText(
          "This step is optional. You can skip it — every required step is done.",
        ),
      ).toBeAttached();
      await page.waitForTimeout(1500);
      await centre(
        page,
        main.getByText(
          "Your membership ladder first, then the ranks your members hold",
          { exact: false },
        ),
      );
    });

    await shot("ladder", async () => {
      await centre(page, page.locator("#name-active"));
      for (const [id, name, years] of [
        ["probationary", "Probationary", "0"],
        ["active", "Active Member", "1"],
        ["senior", "Senior Member", "10"],
        ["life", "Life Member", "20"],
      ] as const) {
        await expect(page.locator(`#name-${id}`)).toHaveValue(name);
        await expect(page.locator(`#years-${id}`)).toHaveValue(years);
      }
    });

    await shot("rename", async () => {
      await retype("#name-active", "Full Member");
      await page.waitForTimeout(300);
      await retype("#years-active", "2");
      await expect(page.locator("#years-active")).toHaveValue("2");
      // The owner's rung: renamable, not removable.
      await expect(
        ladder.getByRole("button", { name: "Remove Full Member" }),
      ).toBeDisabled();
      await centre(
        page,
        ladder.getByText("Your own account is on", { exact: false }),
      );
      await expect(
        ladder.getByText("Your own account is on", { exact: false }),
      ).toContainText("Full Member");
    });

    await shot("rights", async () => {
      const show = ladder.getByRole("button", { name: "Show details" });
      await tap(page, show.first());
      const office = ladder.getByRole("checkbox", {
        name: /Can hold elected office/,
      });
      await expect(office).not.toBeChecked();
      await centre(page, office);
      await page.waitForTimeout(1800);
      await tap(page, show.last());
      const exempt = ladder.getByRole("checkbox", {
        name: /Exempt from training requirements/,
      });
      await expect(exempt).toBeChecked();
      await expect(ladder.getByRole('checkbox', { name: /Only members who don't ride/ })).toBeChecked();
      await centre(page, exempt);
      await page.waitForTimeout(1200);
      await centre(
        page,
        ladder.getByRole("link", { name: "Election Settings" }),
      );
    });

    await shot("advance", async () => {
      const advance = ladder.getByRole("checkbox", {
        name: /Advance members automatically/,
      });
      await expect(advance).toBeChecked();
      await centre(page, advance);
      await expect(
        ladder.getByText(
          "On the first of each month, a scheduled job promotes",
          { exact: false },
        ),
      ).toBeVisible();
      await page.waitForTimeout(8000);
      const confirms = ladder.getByRole('checkbox', { name: /An officer confirms each member/ }).last();
      await expect(confirms).toBeChecked();
      await centre(page, confirms);
      await page.waitForTimeout(3500);
      await centre(page, advance);
    });

    await shot("rejoin", async () => {
      const rejoin = ladder.getByRole("group", {
        name: "When a former member rejoins",
      });
      await centre(page, rejoin);
      await expect(
        rejoin.getByRole("radio", { name: /Continue prior service/ }),
      ).toBeChecked();
      await page.waitForTimeout(2500);
      await centre(
        page,
        rejoin.getByRole("radio", { name: /Restart at zero/ }),
      );
    });

    await shot("save-tiers", async () => {
      await centre(page, page.locator("#new-tier-name"));
      await page.waitForTimeout(2200);
      const save = ladder.getByRole("button", { name: "Save tiers" });
      await tap(page, save);
      await expect(page.getByText("Membership tiers saved")).toBeVisible();
      await expect(save).toBeHidden();
      expect(state.tierSaves).toHaveLength(1);
      const saved = state.tierSaves[0] ?? {};
      expect(saved).not.toHaveProperty("member_counts");
      expect(saved).not.toHaveProperty("is_saved");
      expect(saved).toMatchObject({
        auto_advance: true,
        rejoin_service_credit: "continue",
        tiers: [
          {
            id: "probationary",
            name: "Probationary",
            years_required: 0,
            sort_order: 0,
          },
          {
            id: "active",
            name: "Full Member",
            years_required: 2,
            sort_order: 1,
          },
          {
            id: "senior",
            name: "Senior Member",
            years_required: 10,
            sort_order: 2,
          },
          {
            id: "life",
            name: "Life Member",
            years_required: 20,
            sort_order: 3,
          },
        ],
      });
      await expect(page.locator("#name-active")).toHaveValue("Full Member");
    });

    await shot("ranks", async () => {
      await centre(
        page,
        rankLadder.getByRole("heading", { name: "Your Rank Ladder" }),
      );
      await expect(rankLadder.locator("div.group")).toHaveCount(8);
      await page.waitForTimeout(1500);
      await centre(page, rankRow("engineer"));
      await expect(
        rankRow("emt").getByText("EMT", { exact: true }).first(),
      ).toBeVisible();
    });

    await shot("rename-rank", async () => {
      const row = rankRow("engineer");
      await row.hover();
      await page.waitForTimeout(600);
      await tap(page, row.getByRole("button", { name: "Edit Engineer" }));
      await expect(rankLadder.getByText("Edit Rank")).toBeVisible();
      // Setup withholds the code field; only the name changes.
      await expect(page.locator("#rank-code")).toHaveCount(0);
      await retype("#rank-display-name", "Driver Operator");
      await tap(
        page,
        rankLadder.getByRole("button", { name: "Save", exact: true }),
      );
      await expect(page.getByText("Rank updated")).toBeVisible();
      await expect(
        row.getByText("Driver Operator", { exact: true }),
      ).toBeVisible();
      expect(state.rankPatches).toEqual([
        { id: rankId(5), body: { display_name: "Driver Operator" } },
      ]);
      await centre(page, row);
    });

    await shot("add-rank", async () => {
      await tap(page, rankLadder.getByRole("button", { name: "Add Rank" }));
      await expect(rankLadder.getByText("New Rank")).toBeVisible();
      await retype("#rank-display-name", "Firefighter II");
      await tap(
        page,
        rankLadder.getByRole("button", { name: "Add", exact: true }),
      );
      await expect(page.getByText("Rank added")).toBeVisible();
      expect(state.rankCreates).toEqual([
        {
          rank_code: "firefighter_ii",
          display_name: "Firefighter II",
          sort_order: 8,
        },
      ]);
      const row = rankRow("firefighter_ii");
      await centre(page, row);
      await tap(page, row.getByRole("button", { name: "Move up" }));
      await page.waitForTimeout(500);
      await tap(page, row.getByRole("button", { name: "Move up" }));
      await expect(rankLadder.locator("div.group").nth(6)).toContainText(
        "Firefighter II",
      );
      // The ladder redraws at once and each reorder is sent behind it, so the
      // second tap's request can still be in flight when the row has moved.
      await expect
        .poll(() => state.reorders.at(-1))
        .toEqual([
          { id: rankId(0), sort_order: 0 },
          { id: rankId(1), sort_order: 1 },
          { id: rankId(2), sort_order: 2 },
          { id: rankId(3), sort_order: 3 },
          { id: rankId(4), sort_order: 4 },
          { id: rankId(5), sort_order: 5 },
          { id: NEW_RANK_ID, sort_order: 6 },
          { id: rankId(6), sort_order: 7 },
          { id: rankId(7), sort_order: 8 },
        ]);
    });

    await shot("seats", async () => {
      const row = rankRow("firefighter_ii");
      await tap(
        page,
        row.getByRole("button", {
          name: "+ Choose shift positions this rank can fill",
        }),
      );
      await expect(
        row.getByText("Select the shift positions this rank can fill:"),
      ).toBeVisible();
      await page.waitForTimeout(600);
      await tap(
        page,
        row.getByRole("button", { name: "Firefighter", exact: true }),
      );
      await expect(
        row.getByRole("button", { name: "Firefighter", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await tap(page, row.getByRole("button", { name: "EMT", exact: true }));
      await expect(
        row.getByRole("button", { name: "EMT", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
      await page.waitForTimeout(800);
      await tap(page, row.getByRole("button", { name: "Done" }));
      await expect.poll(() => state.rankPatches.length).toBe(3);
      expect(state.rankPatches.slice(1)).toEqual([
        { id: NEW_RANK_ID, body: { eligible_positions: ["firefighter"] } },
        {
          id: NEW_RANK_ID,
          body: { eligible_positions: ["firefighter", "ems"] },
        },
      ]);
    });

    await shot("rank-vs-position", async () => {
      const badge = rankRow("firefighter_ii").getByText(
        "No default permissions",
      );
      await expect(badge).toBeVisible();
      await expect(
        rankRow("firefighter").getByText("No default permissions"),
      ).toHaveCount(0);
      await centre(page, badge);
      await page.waitForTimeout(2500);
      await centre(
        page,
        rankLadder.getByText("Most access comes from a position", {
          exact: false,
        }),
      );
    });

    await shot("positions", async () => {
      await expect(selectedCount).toHaveText("39");
      await centre(
        page,
        main.getByRole("heading", { name: "Available Position Templates" }),
      );
      await page.waitForTimeout(1500);
      await centre(
        page,
        main.getByRole("heading", { name: "Leadership", exact: true }),
      );
      // Held until the narration reaches the two aides, then moved to them.
      await page.waitForTimeout(7000);
      await centre(
        page,
        main
          .getByText("Administrative Aide to the Chief", { exact: true })
          .first(),
      );
      // Regular Member's own category starts collapsed; the selected list shows it.
      await expect(
        main.getByRole("button", {
          name: "Regular Member - click to expand permissions",
          exact: true,
        }),
      ).toBeAttached();
      await expect(
        main.getByRole("button", {
          name: "IT Manager - click to expand permissions",
          exact: true,
        }),
      ).toBeAttached();
    });

    await shot("permissions", async () => {
      await tap(
        page,
        main.getByRole("button", {
          name: "Chief - click to expand permissions",
          exact: true,
        }),
      );
      const chief = positionCard("Chief");
      await expect(
        chief.getByRole("button", {
          name: "Disable manage permission for Member Management",
        }),
      ).toBeVisible();
      await expect(
        chief.getByRole("button", {
          name: "Disable manage permission for Events & RSVP",
        }),
      ).toBeVisible();
      await centre(
        page,
        chief.getByText("Organization Settings", { exact: true }),
      );
      await page.waitForTimeout(1500);
      await tap(
        page,
        main.getByRole("button", {
          name: "Firefighter - click to expand permissions",
          exact: true,
        }),
      );
      const firefighter = positionCard("Firefighter");
      await expect(
        firefighter.getByRole("button", {
          name: "Disable view permission for Member Management",
        }),
      ).toBeVisible();
      await expect(
        firefighter.getByRole("button", {
          name: "Enable manage permission for Member Management",
        }),
      ).toBeVisible();
      await expect(
        firefighter.getByRole("button", {
          name: "Enable view permission for Training & Certifications",
        }),
      ).toHaveCount(0);
      const hidden = firefighter.getByText(
        "13 modules you did not enable are hidden.",
        { exact: false },
      );
      await centre(page, hidden);
      await expect(
        firefighter.getByRole("button", { name: "Show all modules" }),
      ).toBeVisible();
    });

    await shot("lieutenant", async () => {
      await centre(page, main.getByText("How Permissions Work"));
      await page.waitForTimeout(1500);
      await tap(
        page,
        main.getByRole("button", {
          name: "Lieutenant - click to expand permissions",
          exact: true,
        }),
      );
      const lieutenant = positionCard("Lieutenant");
      const manageEvents = lieutenant.getByRole("button", {
        name: "Enable manage permission for Events & RSVP",
      });
      await centre(page, manageEvents);
      await tap(page, manageEvents);
      await expect(
        lieutenant.getByRole("button", {
          name: "Disable manage permission for Events & RSVP",
        }),
      ).toBeVisible();
    });

    await shot("custom", async () => {
      const remove = main.getByRole("button", {
        name: "Remove Meeting Hall Coordinator position",
      });
      await centre(page, remove);
      await tap(page, remove);
      await expect(remove).toHaveCount(0);
      await expect(selectedCount).toHaveText("38");
      await page.waitForTimeout(1500);
      await tap(
        page,
        main.getByRole("button", { name: "Create Custom Position" }),
      );
      const dialog = page.getByRole("dialog", {
        name: "Create Custom Position",
      });
      await dialog.waitFor();
      await retype("#custom-position-name", "Chaplain");
      await retype(
        "#custom-position-description",
        "Offers support to members and their families",
      );
      await tap(page, dialog.getByRole("button", { name: "Create Position" }));
      await expect(
        page.getByText("Created custom position: Chaplain"),
      ).toBeVisible();
      await expect(selectedCount).toHaveText("39");
      const chaplain = positionCard("Chaplain");
      await expect(chaplain.getByText("Custom", { exact: true })).toBeVisible();
      await centre(page, chaplain);
    });

    await shot("continue", async () => {
      const go = main.getByRole("button", { name: "Continue to Stations" });
      await centre(page, go);
      await page.waitForTimeout(1500);
      await tap(page, go);
      await expect(
        page.getByText(
          "Positions saved: 1 created, 38 updated, removed: Meeting Hall Coordinator",
        ),
      ).toBeVisible();
      await page.waitForURL("**/onboarding/stations");
      await page.getByRole("heading", { name: "Your Stations" }).waitFor();

      expect(state.positions?.session).toBe(SESSION);
      expect(state.positions?.csrf).toBe(CSRF);
      const sent = (state.positions?.body.positions ?? []) as {
        id: string;
        name: string;
        description: string;
        priority: number;
        permissions: Record<string, { view: boolean; manage: boolean }>;
        is_custom: boolean;
      }[];
      const byId = new Map(sent.map((p) => [p.id, p]));
      expect(sent).toHaveLength(39);
      expect(byId.has("meeting_hall_coordinator")).toBe(false);
      for (const kept of [
        "it_manager",
        "member",
        "fire_chief",
        "firefighter",
        "emt",
      ])
        expect(byId.has(kept)).toBe(true);
      expect(byId.get("member")).toMatchObject({
        name: "Regular Member",
        is_custom: false,
      });
      expect(byId.get("lieutenant")?.permissions).toMatchObject({
        events: { view: true, manage: true },
        training: { view: true, manage: true },
        scheduling: { view: true, manage: true },
        members: { view: true, manage: false },
      });
      // Untouched, so exactly the seeded grants.
      expect(byId.get("firefighter")?.permissions).toMatchObject({
        members: { view: true, manage: false },
        events: { view: true, manage: false },
        positions: { view: false, manage: false },
        settings: { view: false, manage: false },
      });
      const chaplain = byId.get("chaplain");
      expect(chaplain).toMatchObject({
        name: "Chaplain",
        description: "Offers support to members and their families",
        priority: 50,
        is_custom: true,
      });
      expect(Object.values(chaplain?.permissions ?? {})).toHaveLength(20);
      for (const tier of Object.values(chaplain?.permissions ?? {}))
        expect(tier).toEqual({ view: true, manage: false });
      await settle(page);
    });
  });

  expect(state.unexpected).toEqual([]);
});
