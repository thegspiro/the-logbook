/**
 * Screenshots for the in-app Learning Center lessons.
 *
 * Separate from `capture.mjs` on purpose: that pipeline is keyed to
 * placeholders in `docs/training/*.md`, and a lesson step has none. Output goes
 * to `frontend/public/lesson-images/`, which `LearningPathPage` serves outside
 * the service worker's precache.
 *
 * Every shot is taken as the ordinary demo member, at a narrow desktop width and
 * clipped to the region the lesson is about, because a lesson column is ~700px
 * wide and a full 1440px page shrinks its text past reading.
 *
 *   node scripts/screenshots/learning-center.mjs                  # all
 *   node scripts/screenshots/learning-center.mjs --only gear      # ids containing "gear"; comma-separate several
 *
 * Run `seed_demo_data.py` first (see README.md). Needs the stack from
 * `dev_env.sh`.
 */

import { chromium } from "@playwright/test";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { DEMO_MEMBER_CREDENTIALS, demoApparatusCrew } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(HERE, "../../frontend/public/lesson-images");
const BASE_URL = process.env.SCREENSHOT_BASE_URL || "http://localhost:3000";

const WIDE = { width: 1100, height: 800 };
const PHONE = { width: 390, height: 844 };

const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

const installBanner = (page) =>
  page
    .getByText("Install The Logbook")
    .first()
    .locator("xpath=ancestor::div[contains(@class,'rounded-lg')][1]");

/**
 * An event the member has open, in the middle of its check-in window.
 *
 * The demo's running event goes stale as the days pass, so the real answer for
 * one event is returned with its window moved around now. Everything else on the
 * page is the live response.
 */
const liveEventPage = (id, attended) => ({
  id,
  route: "/events",
  beforeNavigate: async (page) => {
    const list = await (
      await page.context().request.get(`${BASE_URL}/api/v1/events?limit=100`)
    ).json();
    const events = Array.isArray(list)
      ? list
      : (list.items ?? list.events ?? []);
    const event =
      events.find((e) => e.title === "Company Drill — In Progress") ??
      events[0];
    await page.route(
      new RegExp(`/api/v1/events/${event.id}(\\?|$)`),
      async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const now = Date.now();
        body.check_in_opens_at = new Date(now - 3_600_000).toISOString();
        body.check_in_closes_at = new Date(now + 2 * 3_600_000).toISOString();
        body.user_attended = attended;
        body.is_cancelled = false;
        body.is_draft = false;
        body.attendance_finalized_at = null;
        await route.fulfill({ response, json: body });
      },
    );
    page.__eventId = event.id;
  },
  prepare: async (page) => {
    await page.goto(`${BASE_URL}/events/${page.__eventId}`, {
      waitUntil: "domcontentloaded",
    });
    await page
      .getByText(attended ? /You.re checked in/ : "Check In", { exact: false })
      .first()
      .waitFor();
  },
  clip: (page) => page.locator("main").first(),
  crop: { top: 0, height: 205 },
});

const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex > -1 ? process.argv[onlyIndex + 1] : null;

const settle = async (page) => {
  await page.waitForLoadState("networkidle", { timeout: 15_000 });
  await page.waitForTimeout(400);
};

/**
 * Each shot: `id` is the file name, `route` the page, `viewport` defaults to
 * WIDE, `prepare` drives the UI into the pictured state, `clip` picks the
 * region (a locator factory; omitted means the viewport) and `crop` keeps only
 * the top `height` pixels of that region, below `top`. A lesson column is
 * ~700px wide, so a full-length page is trimmed to the part the step is about.
 */
/** The demo department has no apparatus events, so both lessons' data is served. */
const demoCrewTemplates = async (page) => {
  // The coordinator lesson's screen, without signing in as an administrator:
  // the member's own profile is returned with the two grants added.
  await page.route("**/api/v1/auth/me", async (route) => {
    const response = await route.fetch();
    const me = await response.json();
    await route.fulfill({
      response,
      json: {
        ...me,
        permissions: [
          ...(me.permissions ?? []),
          "events.manage",
          "apparatus_events.manage",
        ],
      },
    });
  });
  await page.route("**/api/v1/apparatus-events/options", (route) =>
    route.fulfill({
      json: {
        apparatus: [
          {
            id: "demo-engine",
            unit_number: "Engine 1",
            name: "Engine 1",
            required_evoc_level_name: "EVOC",
            status_name: "In Service",
            is_available: true,
          },
        ],
        categories: [{ id: "demo-outreach", name: "Community outreach" }],
        mapped_event_types: [],
      },
    }),
  );
  const seat = (id, name, count, seat_type, is_essential) => ({
    id,
    name,
    count,
    seat_type,
    is_essential,
    note: null,
  });
  await page.route("**/api/v1/apparatus-events/templates", (route) =>
    route.fulfill({
      json: [
        {
          id: "demo-santamobile",
          name: "Santamobile — Full",
          description: null,
          event_type: "public_education",
          default_start_time: "18:00",
          duration_minutes: 210,
          location: "Oakville neighborhood route",
          admin_hours_category_id: "demo-outreach",
          admin_hours_category_name: "Community outreach",
          evoc_mode: "enforce",
          allow_self_signup: true,
          require_signup_approval: false,
          show_on_schedule: true,
          duplicated_from_id: null,
          duplicated_from_name: null,
          total_seats: 6,
          nights_scheduled: 0,
          last_scheduled_at: null,
          units: [
            {
              id: "demo-unit",
              apparatus_id: "demo-engine",
              unit_number: "Engine 1",
              apparatus_name: "Engine 1",
              required_evoc_level_name: "EVOC",
              seats: [
                seat("driver", "Driver", 1, "driver", true),
                seat("spotter", "Spotter", 2, "general", true),
                seat("elf", "Elf", 3, "general", false),
              ],
            },
          ],
        },
      ],
    }),
  );
};

const shots = [
  {
    id: "getting-started-dashboard",
    route: "/dashboard",
    clip: (page) => page.locator("[data-page-main], main").first(),
    crop: { top: 0, height: 830 },
  },
  {
    id: "getting-started-notifications",
    route: "/account?tab=notifications",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 700 },
  },
  {
    id: "getting-started-directory",
    route: "/account?tab=privacy",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 780 },
  },
  {
    id: "mobile-offline",
    route: "/dashboard",
    prepare: async (page) => {
      await page.context().setOffline(true);
      await page.evaluate(() => window.dispatchEvent(new Event("offline")));
      await page.waitForTimeout(600);
    },
    cleanup: async (page) => {
      await page.context().setOffline(false);
      await page.evaluate(() => window.dispatchEvent(new Event("online")));
    },
    clip: (page) =>
      page
        .getByText(/^Offline/)
        .first()
        .locator("xpath=.."),
  },
  {
    id: "events-checkin",
    route: "/events",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 640 },
  },
  {
    id: "training-submit",
    route: "/training/submit",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 1250 },
  },
  {
    id: "training-verify",
    route: "/training/submit",
    clip: (page) =>
      page.getByText("Recent Submissions").first().locator("xpath=../.."),
  },
  {
    id: "training-knowledge-test",
    route: "/training/knowledge-tests",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 420 },
  },
  {
    id: "scheduling-my-shifts",
    route: "/scheduling?tab=my-shifts",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 830 },
  },
  {
    id: "scheduling-open-shifts",
    route: "/scheduling?tab=open-shifts",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 620 },
  },
  {
    id: "scheduling-requests",
    route: "/scheduling?tab=requests",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 390 },
  },
  {
    id: "getting-started-account",
    route: "/account?tab=account",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 760 },
  },
  {
    id: "mobile-install-android",
    route: "/dashboard",
    viewport: PHONE,
    prepare: async (page) => {
      // Chromium only fires this for an installable site over HTTPS, so the
      // dev server never does; the banner is the app's own response to it.
      await page.evaluate(() =>
        window.dispatchEvent(new Event("beforeinstallprompt")),
      );
      await page.getByText("Install The Logbook").waitFor();
    },
    clip: installBanner,
  },
  {
    id: "mobile-install-iphone",
    route: "/dashboard",
    viewport: PHONE,
    freshPage: true,
    beforeNavigate: async (page) => {
      await page.addInitScript((userAgent) => {
        Object.defineProperty(navigator, "userAgent", {
          get: () => userAgent,
        });
      }, IPHONE_SAFARI);
    },
    prepare: async (page) => {
      await page.getByText("Install The Logbook").waitFor();
    },
    clip: installBanner,
  },
  {
    id: "mobile-push",
    route: "/account?tab=notifications",
    // The switch renders only where the browser supports push AND the server
    // has VAPID keys, which the demo backend does not.
    beforeNavigate: async (page) => {
      await page.route("**/notifications/push/config", (route) =>
        route.fulfill({
          json: { enabled: true, public_key: "BDemoKeyForScreenshotOnly" },
        }),
      );
    },
    prepare: async (page) => {
      await page.getByText("Push Notifications on This Device").waitFor();
    },
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 640 },
  },
  {
    id: "events-rsvp-card",
    route: "/events",
    clip: (page) =>
      page
        .getByRole("button", { name: "Not Going" })
        .first()
        .locator("xpath=ancestor::*[contains(@class,'card')][1]"),
  },
  {
    id: "events-missed-checkin",
    route: "/events",
    prepare: async (page) => {
      await page.getByRole("button", { name: /^Past/ }).first().click();
      await page.getByText("Pump Panel Practice").first().click();
      await page.getByRole("button", { name: "I was there" }).waitFor();
    },
    clip: (page) =>
      page
        .getByRole("button", { name: "I was there" })
        .locator("xpath=ancestor::*[contains(@class,'card')][1]"),
  },
  {
    id: "training-history",
    route: "/training/my-training",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 900 },
  },
  {
    id: "gear-sizes",
    route: "/inventory/my-equipment",
    prepare: async (page) => {
      await page.getByRole("button", { name: "My Sizes" }).click();
      await page.getByRole("dialog").waitFor();
    },
    clip: (page) => page.getByRole("dialog").locator(".modal-panel").first(),
  },
  {
    id: "gear-request",
    route: "/inventory/my-equipment",
    prepare: async (page) => {
      await page.getByRole("button", { name: "Request Equipment" }).click();
      await page.getByRole("dialog").waitFor();
    },
    clip: (page) => page.getByRole("dialog").locator(".modal-panel").first(),
  },
  {
    id: "getting-started-needs-you",
    route: "/dashboard",
    // The demo member has no certification inside the readiness window, so one
    // is added to the real my-training answer; every other field is the live
    // response.
    beforeNavigate: async (page) => {
      await page.route(
        /\/training\/module-config\/my-training(\?|$)/,
        async (route) => {
          const response = await route.fetch();
          const body = await response.json();
          const expires = new Date(Date.now() + 21 * 86_400_000);
          body.certifications = [
            {
              id: "screenshot-cert",
              course_name: "EMT-Basic Recertification",
              expiration_date: expires.toISOString().slice(0, 10),
              is_expired: false,
              days_until_expiry: 21,
            },
            ...(body.certifications ?? []),
          ];
          await route.fulfill({ response, json: body });
        },
      );
    },
    prepare: async (page) => {
      await page.getByText("Needs you").first().waitFor();
    },
    clip: (page) =>
      page.getByText("Needs you").first().locator("xpath=ancestor::section[1]"),
  },
  {
    id: "events-waitlist",
    route: "/events",
    // A full roster is the state; the demo's events all have room, so one
    // event the member has not answered is reported as full.
    beforeNavigate: async (page) => {
      await page.route(/\/api\/v1\/events(\?|$)/, async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        const list = Array.isArray(body)
          ? body
          : (body.items ?? body.events ?? []);
        for (const event of list) {
          if (
            event.title === "Monthly Officers Meeting" &&
            !event.user_rsvp_status
          ) {
            event.max_attendees = 12;
            event.going_count = 12;
            event.occupied_seats = 12;
          }
        }
        await route.fulfill({ response, json: body });
      });
    },
    prepare: async (page) => {
      await page
        .getByRole("button", { name: "Join Waitlist" })
        .first()
        .waitFor();
    },
    clip: (page) =>
      page
        .getByRole("button", { name: "Join Waitlist" })
        .first()
        .locator("xpath=ancestor::*[contains(@class,'card')][1]"),
  },
  {
    id: "events-check-in-page",
    route: "/events",
    // Check-in opens only after a scan of the event's code, which this
    // browser has no camera for; the shot is of the page after that scan.
    beforeNavigate: async (page) => {
      await page.route("**/events/*/qr-check-in-data*", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.check_in_pass = "after-a-scan";
        await route.fulfill({ response, json: body });
      });
    },
    prepare: async (page) => {
      await page.getByRole("link", { name: "Check In" }).first().click();
      await page.waitForURL(/\/check-in$/);
      await page
        .getByRole("button", { name: "Check In to This Event" })
        .waitFor();
    },
    clip: (page) =>
      page
        .getByRole("heading", { name: "Event Check-In" })
        .locator("xpath=ancestor::div[contains(@class,'shadow')][1]"),
  },
  liveEventPage("events-page-check-in", false),
  liveEventPage("events-page-checked-in", true),
  {
    id: "events-check-out",
    route: "/events",
    // A member who is already checked in is the state; the real answer for the
    // event is returned with that member's own check-in time added.
    beforeNavigate: async (page) => {
      await page.route("**/events/*/qr-check-in-data*", async (route) => {
        const response = await route.fetch();
        const body = await response.json();
        body.user_checked_in_at = new Date(
          Date.now() - 3_600_000,
        ).toISOString();
        body.user_checked_out_at = null;
        await route.fulfill({ response, json: body });
      });
    },
    prepare: async (page) => {
      await page.getByRole("link", { name: "Check In" }).first().click();
      await page.getByRole("heading", { name: "Already Checked In" }).waitFor();
    },
    clip: (page) =>
      page
        .getByRole("heading", { name: "Already Checked In" })
        .locator("xpath=ancestor::div[contains(@class,'shadow')][1]"),
  },
  {
    id: "scheduling-not-eligible",
    route: "/scheduling?tab=open-shifts",
    // Every seeded member is cleared for something, so the server's answer for
    // one shift is replaced with "not cleared".
    beforeNavigate: async (page) => {
      await page.route("**/scheduling/eligibility/positions?*", (route) =>
        route.fulfill({
          json: { positions: [], open_positions: [], is_excluded: true },
        }),
      );
    },
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /Sign up for shift/ })
        .first()
        .click();
      await page.getByText("You are not eligible").waitFor();
    },
    clip: (page) =>
      page
        .getByRole("heading", { name: "Sign Up for Shift" })
        .locator(
          "xpath=ancestor::div[.//button[normalize-space()='Cancel']][1]",
        ),
  },
  {
    id: "scheduling-pick-up",
    route: "/scheduling?tab=requests",
    // A second member's open swap; the demo's one open swap is the viewer's own.
    beforeNavigate: async (page) => {
      const swapDate = new Date(Date.now() + 9 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      await page.route("**/scheduling/swap-requests/open", (route) =>
        route.fulfill({
          json: [
            {
              swap_request_id: "screenshot-swap",
              shift_id: "screenshot-shift",
              shift_date: swapDate,
              start_time: `${swapDate}T11:00:00Z`,
              end_time: `${swapDate}T23:00:00Z`,
              position: "firefighter",
              requesting_user_name: "Yuki Tanaka",
              apparatus_label: "Engine 1",
              reason: "Family commitment that evening",
            },
          ],
        }),
      );
    },
    prepare: async (page) => {
      await page
        .getByRole("button", { name: /^Pick up/ })
        .first()
        .waitFor();
    },
    clip: (page) =>
      page
        .getByRole("button", { name: /^Pick up/ })
        .first()
        .locator("xpath=ancestor::section[1]"),
  },
  {
    id: "apparatus-events-take-seat",
    route: "/events",
    freshPage: true,
    beforeNavigate: demoApparatusCrew(false, { asMember: true }),
    prepare: async (page) => {
      const list = await (
        await page.context().request.get(`${BASE_URL}/api/v1/events?limit=100`)
      ).json();
      const events = Array.isArray(list)
        ? list
        : (list.items ?? list.events ?? []);
      const event = events.find((e) => e.title === "Monthly Business Meeting");
      if (!event) throw new Error("the demo has no Monthly Business Meeting");
      await page.goto(`${BASE_URL}/events/${event.id}?tab=staffing`, {
        waitUntil: "domcontentloaded",
      });
      await page
        .getByRole("button", { name: /^Sign myself up as/ })
        .first()
        .waitFor();
    },
    clip: (page) => page.locator('[aria-labelledby="crew-heading"]'),
  },
  {
    id: "apparatus-events-template",
    route: "/events/admin?tab=apparatus_events",
    freshPage: true,
    beforeNavigate: demoCrewTemplates,
    prepare: async (page) => {
      await page.getByRole("button", { name: /^Edit/ }).first().click();
      await page.getByRole("region", { name: "Engine 1" }).waitFor();
    },
    clip: (page) => page.getByRole("region", { name: "Engine 1" }),
  },
  {
    id: "gear-issued",
    route: "/inventory/my-equipment",
    clip: (page) => page.locator("main").first(),
    crop: { top: 0, height: 560 },
  },
];

async function signIn(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await settle(page);
  await page
    .getByLabel(/username|email/i)
    .first()
    .fill(DEMO_MEMBER_CREDENTIALS.username);
  await page
    .getByLabel(/password/i)
    .first()
    .fill(DEMO_MEMBER_CREDENTIALS.password);
  await page
    .getByRole("button", { name: /sign in|log ?in/i })
    .first()
    .click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  await settle(page);
}

function chromiumPath() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH)
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  const preinstalled = "/opt/pw-browsers/chromium";
  return existsSync(preinstalled) ? preinstalled : undefined;
}

await mkdir(OUT_DIR, { recursive: true });
const browser = await chromium.launch({ executablePath: chromiumPath() });
const context = await browser.newContext({
  viewport: WIDE,
  deviceScaleFactor: 1,
  colorScheme: "light",
});
const page = await context.newPage();
await signIn(page);

let failed = 0;
for (const shot of shots) {
  if (only && !only.split(",").some((part) => shot.id.includes(part))) continue;
  const shotPage = shot.freshPage ? await context.newPage() : page;
  try {
    await shotPage.setViewportSize(shot.viewport || WIDE);
    if (shot.beforeNavigate) await shot.beforeNavigate(shotPage);
    await shotPage.goto(`${BASE_URL}${shot.route}`, {
      waitUntil: "domcontentloaded",
    });
    await settle(shotPage);
    if (shot.prepare) await shot.prepare(shotPage);
    const target = shot.clip ? shot.clip(shotPage) : null;
    const path = resolve(OUT_DIR, `${shot.id}.png`);
    if (target && shot.crop) {
      // Tall enough that nothing scrolls, so the box is in page coordinates.
      const width = (shot.viewport || WIDE).width;
      await shotPage.setViewportSize({ width, height: 2600 });
      await shotPage.waitForTimeout(400);
      const box = await target.boundingBox();
      if (!box) throw new Error("clip region is not on the page");
      const height = Math.min(shot.crop.height, box.height - shot.crop.top);
      await shotPage.screenshot({
        path,
        clip: { x: box.x, y: box.y + shot.crop.top, width: box.width, height },
      });
    } else if (target) await target.screenshot({ path });
    else await shotPage.screenshot({ path });
    console.log(`ok   ${shot.id}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${shot.id}: ${String(error.message).split("\n")[0]}`);
  } finally {
    if (shot.cleanup) {
      try {
        await shot.cleanup(shotPage);
      } catch (error) {
        failed += 1;
        console.log(
          `FAIL ${shot.id} cleanup: ${String(error.message).split("\n")[0]}`,
        );
      }
    }
    // A mocked route must not outlive its shot on the shared page.
    await shotPage.unrouteAll({ behavior: "ignoreErrors" });
    if (shot.freshPage) await shotPage.close();
  }
}

await browser.close();
process.exit(failed ? 1 : 0);
