#!/usr/bin/env node
/**
 * Capture documentation screenshots from a running demo environment.
 *
 * Drives the real application with Playwright against the dev server, so the
 * images stay in step with the UI rather than being hand-assembled. Shots are
 * declared in `manifest.mjs`; each entry names the docs placeholder it fills,
 * the route to visit, and any interaction needed to reach the pictured state.
 *
 * Prerequisites (see README.md in this directory):
 *   - backend on :3001, frontend dev server on :3000
 *   - `bootstrap_demo.py` and `seed_demo_data.py` already run
 *
 * Usage:
 *   node scripts/screenshots/capture.mjs [--only <id-prefix>[,<id-prefix>...]] [--headed]
 */

import { chromium } from "@playwright/test";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DEMO_COMPLIANCE_CREDENTIALS,
  DEMO_CREDENTIALS,
  DEMO_FORWARDEE_CREDENTIALS,
  DEMO_GEARLESS_CREDENTIALS,
  DEMO_TRAINING_OFFICER_CREDENTIALS,
  DEMO_EVALUATION_MEMBER_CREDENTIALS,
  DEMO_MEMBER_CREDENTIALS,
  DEMO_MFA_GRACE_CREDENTIALS,
  DEMO_ON_LEAVE_CREDENTIALS,
  DEMO_SECOND_MEMBER_CREDENTIALS,
  DEMO_SECRETARY_CREDENTIALS,
  DEMO_SHIFT_OFFICER_CREDENTIALS,
  DEMO_TREASURER_CREDENTIALS,
  SHOTS,
} from "./manifest.mjs";
import {
  TOTP_PERIOD_SECONDS,
  codeStepVerdict,
  readAdminTotpSecret,
  readMemberTotpSecret,
  totpForStep,
  totpStep,
} from "./totp.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const OUTPUT_DIR = resolve(REPO_ROOT, "docs", "training", "images");
const WIKI_OUTPUT_DIR = resolve(REPO_ROOT, "wiki", "images");
const BASE_URL = process.env.SCREENSHOT_BASE_URL || "http://localhost:3000";

if (!DEMO_CREDENTIALS.password) {
  throw new Error(
    "SCREENSHOT_ADMIN_PASSWORD must be set to the password used during bootstrap",
  );
}

const run = promisify(execFile);

/**
 * Shrink a capture in place with pngquant.
 *
 * Playwright's PNGs are 24-bit and run ~500 KB each; full coverage of the
 * guides would put well over 100 MB of binaries into git history. Git LFS is
 * the usual answer but this environment's network policy blocks the LFS
 * endpoint, so the bytes have to come out of the file itself. Quantising to a
 * palette takes roughly 75% off with no visible difference on flat UI
 * screenshots — text stays crisp, which is the only thing that matters here.
 *
 * Missing pngquant is not fatal: the capture is still correct, just larger.
 */
async function optimize(target) {
  try {
    const before = (await stat(target)).size;
    await run("pngquant", [
      "--quality=70-92",
      "--speed",
      "1",
      "--force",
      "--output",
      target,
      target,
    ]);
    return before - (await stat(target)).size;
  } catch {
    return 0;
  }
}

/** Desktop framing matches the guides, which describe full-width layouts. */
const DESKTOP = { width: 1440, height: 900 };
// iPhone 12/13/14 logical size. Narrower than the 414x896 (iPhone 11 Pro Max)
// this used to be, and deliberately: 390 is the width the guides and the
// screenshot audit both name, and the tighter one is the honest test of the
// 44px touch minimum -- a row that fits at 414 can still collide at 390.
const MOBILE = { width: 390, height: 844 };

/**
 * A shot's `viewport`: "mobile", omitted for desktop, or an explicit
 * `{ width, height }`.
 *
 * The explicit form exists for elements sized against the viewport rather than
 * their content — a modal at `max-h-[90dvh]` with its own scrollbar is as tall
 * as the window and no taller, so neither a full-page shot nor an element shot
 * can reach the buttons at its foot. Giving that one shot a taller window is
 * the only framing that contains the whole dialog.
 */
function viewportFor(shot) {
  if (!shot.viewport) return DESKTOP;
  if (shot.viewport === "mobile") return MOBILE;
  return shot.viewport;
}

const args = process.argv.slice(2);
const onlyIndex = args.indexOf("--only");
// Comma-separated prefixes, so a run can target exactly the shots that
// failed ("--only 03-09,03-31,03-58") instead of a whole guide per invocation.
if (onlyIndex >= 0 && !args[onlyIndex + 1]) {
  throw new Error("--only requires at least one id prefix");
}
const only =
  onlyIndex >= 0 ? args[onlyIndex + 1].split(",").filter(Boolean) : null;
const headed = args.includes("--headed");

/**
 * The dashboard and most list pages fetch on mount, and several render a
 * skeleton first. Waiting for network idle alone still catches mid-animation
 * frames, so settle on both.
 */
async function settle(page) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForTimeout(700);
  // Then wait out any spinner. A tab switch mounts its panel, which fetches on
  // mount — the request has not been issued yet when networkidle resolves, so
  // the wait above returns while the panel is still a spinner and the shot
  // captures loading state instead of content. Bounded and best-effort: a page
  // that legitimately spins forever should still produce an image to look at.
  await page
    .waitForFunction(
      () => document.querySelectorAll(".animate-spin").length === 0,
      undefined,
      { timeout: 15_000 },
    )
    .catch(() => {});
}

/**
 * A page whose module has no seeded records renders an empty state instead of
 * the populated view the guides describe. Publishing one of those in place of a
 * placeholder would replace an accurate description with a misleading picture,
 * so shots are flagged here and the applier leaves the placeholder alone.
 */
const EMPTY_STATE =
  /\bno [a-z .'-]{2,40}\b(found|yet|scheduled|available|to show)|get started by (creating|adding)|nothing (here|to show)|^no\s+[a-z0-9 .'-]{2,60}$/i;

/**
 * The app's ErrorBoundary renders this when a page throws during render. It is
 * a normal-looking screenshot of a broken page — no exception reaches
 * Playwright, the capture "succeeds", and without this check the error card
 * gets published into a guide as though it were the feature. Treated as a hard
 * failure rather than an empty state: an empty module is a fact about the demo
 * data, a crash is a bug to fix.
 */
const CRASHED = /Oops! Something went wrong|Show error details/i;

/**
 * Pages that render an in-page error instead of content — a print view opened
 * without the record id it expects, a detail page whose id does not resolve.
 * Like a crash this screenshots as a normal page and reads as a broken feature,
 * and unlike an empty state it is the shot's own fault: the manifest sent the
 * page somewhere it cannot render. Failing the shot is what surfaces that.
 */
const PAGE_ERROR =
  /no [a-z ]{2,30} (id |ids )?(provided|specified|selected)|failed to load|could not be loaded|unable to load|invalid (id|request)|go back to [a-z ]{2,30} and select/i;

async function detectPageError(page) {
  const text = await pageText(page);
  const match = text.match(PAGE_ERROR);
  return match ? match[0].trim() : null;
}

/**
 * The page's visible text, for the three checks below.
 *
 * Deliberately not caught. This one read feeds `detectCrash`,
 * `detectPageError` AND `detectEmptyState`, so `.catch(() => "")` cleared all
 * three guards at once: an empty string matches no pattern, so a read that
 * failed reported a page with no crash, no error and no empty state — the
 * exact clean bill of health the checks exist to withhold. `detectCrash` is
 * the one that matters most, since its own comment calls a crash "a bug to
 * fix" rather than a fact about the demo data.
 *
 * A blank page does not reject — `innerText` on an empty body returns "" —
 * so a rejection here means the read itself failed (a destroyed execution
 * context, a navigation mid-read). That is a fault worth reporting, and the
 * caller is inside the per-shot try, so it is recorded against this shot.
 */
async function pageText(page) {
  return page.locator("main, body").first().innerText();
}

async function detectCrash(page) {
  const text = await pageText(page);
  return CRASHED.test(text);
}

/**
 * A page wider than its own viewport, and the widest in-flow elements causing it.
 *
 * This is the one layout fault a screenshot cannot show you: a full-page
 * capture widens to the document, so a phone shot of a sideways-scrolling page
 * comes out looking perfectly composed at 690px and only the pixel dimensions
 * give it away. Checking it here caught a wizard footer whose three no-wrap
 * controls did not fit in 390px.
 *
 * Fixed and absolute elements are skipped: they stretch to whatever the
 * document already is, so they report the symptom rather than the cause.
 */
async function detectHorizontalOverflow(page) {
  // Not caught: `null` is this function's "measured, and it does not overflow"
  // answer, so swallowing a rejection made a page that could not be measured
  // indistinguishable from a clean one. Overflow is reported rather than fatal,
  // but "I could not look" must not read as "I looked and it is fine" — and a
  // rejecting evaluate this late means the context died, which invalidates the
  // crash and empty-state checks that ran just before it too.
  return page.evaluate(() => {
    const de = document.documentElement;
    if (de.scrollWidth <= de.clientWidth + 1) return null;
    const culprits = [...document.querySelectorAll("body *")]
      .filter((el) => {
        const position = getComputedStyle(el).position;
        if (position === "fixed" || position === "absolute") return false;
        return el.getBoundingClientRect().right > de.clientWidth + 1;
      })
      .slice(0, 3)
      .map(
        (el) =>
          `<${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 70)}">`,
      );
    return {
      scrollWidth: de.scrollWidth,
      clientWidth: de.clientWidth,
      culprits,
    };
  });
}

/**
 * Longest line that can plausibly *be* an empty-state message rather than
 * merely contain the words. Empty states are standalone headings or one-liners
 * ("No certifications expiring within 90 days", "No Integrations Yet"); the
 * false positives are the same words buried mid-sentence in body copy.
 */
const EMPTY_STATE_MAX_LINE = 80;

/**
 * The last alternative in EMPTY_STATE — a whole short line beginning "No …" —
 * is only safe because of the line scoping below, and it closes a real gap:
 * the earlier pattern required the phrase to end in found/yet/scheduled/
 * available/to show, so "No certifications expiring within 90 days" scanned as
 * populated. That page was published-eligible while showing nothing, which is
 * the failure this whole check exists to prevent.
 */

/**
 * Option labels that name a control's neutral default rather than an absence
 * of data.
 *
 * Named one by one, and it has to stay that way. The first version of this
 * excluded EVERY `<option>` on the page, which is wrong in the dangerous
 * direction: a select is exactly where several screens put their real empty
 * state — `FacilityRoomPicker` renders "No rooms available" as its only
 * option, `SchedulingPage` renders "No templates match …" as a disabled one —
 * so a blanket exclusion made an empty screenshot of either publishable. Only
 * a label that means "no filter applied" belongs here.
 */
const NEUTRAL_OPTION_LABELS = new Set(["No grouping"]);

/**
 * The neutral option labels present on the page.
 *
 * A `<select>`'s option labels come back inside `innerText`, and a control's
 * label is not content: the items list's "Group by" control offers
 * **No grouping**, which the whole-short-line arm of EMPTY_STATE reads as an
 * empty state and which held back four perfectly good captures of a fully
 * populated page. Excluded by exact line match rather than by stripping the
 * elements — a cloned, detached subtree has no layout, so `innerText` on it
 * degrades to `textContent`, collapsing the line breaks the scan below depends
 * on and disabling the check outright.
 *
 * `allTextContents` rather than `allInnerTexts`: the options of a closed select
 * are not rendered, and `innerText` on an unrendered element is unreliable.
 *
 * Deliberately NOT caught. A rejection here — a navigation mid-scan, an
 * execution context torn down — used to degrade to an empty set, which reads
 * as "no neutral labels" and so reports a fully populated page as empty while
 * the command still exits 0. Letting it reject records the shot as failed,
 * which is what a Playwright failure is.
 */
async function optionLabels(page) {
  const texts = await page.locator("option").allTextContents();
  return new Set(
    texts.map((t) => t.trim()).filter((t) => NEUTRAL_OPTION_LABELS.has(t)),
  );
}

/**
 * Did the app keep the route we asked for?
 *
 * Checked immediately after navigation and BEFORE the prepare step, because
 * plenty of prepare steps navigate on purpose -- `openFirstFromApi` goes
 * straight to a record's own page -- and comparing after them would flag that
 * as a failure. Before prepare, any difference is the application's own doing.
 *
 * Only the pathname is compared. The query string cannot be: `/scheduling`
 * appends its own `view=week&date=…` on arrival, so every scheduling shot
 * would fail an equality check on `search`.
 *
 * **And that is the limit of what a URL can tell us.** Measured against this
 * build: `/scheduling?tab=totally-bogus` keeps the bogus parameter in the
 * address bar and renders the Schedule tab underneath it. The URL is not
 * evidence of the screen. That is exactly how a picture of the Schedule tab
 * shipped captioned "Equipment checks tab" (#2341), and it is why `expect`
 * below exists: this function catches a redirect, never a fallback.
 */
function detectWrongPathname(page, route) {
  const asked = new URL(route, BASE_URL).pathname;
  const landed = new URL(page.url()).pathname;
  return asked === landed ? null : { asked, landed };
}

/**
 * Is the thing this shot is *of* actually inside the picture?
 *
 * Two distinct failures, one check. A shot can land on the wrong screen
 * entirely and still succeed (nothing else verifies the screen -- 148 of 516
 * shots carry neither a selector nor a prepare step). And a shot can land on
 * the right screen and frame the subject out of shot: 03-69 satisfied its own
 * wait, because the catalog matches were in the DOM, and photographed an input
 * with every one of them clipped off the bottom of a 390px page.
 *
 * So presence is not enough. The subject has to be within the region the
 * screenshot actually covers:
 *
 *   selector shot  the element's own box -- Playwright clips to it
 *   fullPage       the whole document
 *   otherwise      the viewport, which is the case that clipped 03-69
 *
 * Fully contained rather than merely intersecting: a label with its bottom
 * half cut off is the defect, not a near miss.
 */
async function detectSubjectOutOfFrame(page, shot) {
  const want =
    typeof shot.expect === "string" ? { text: shot.expect } : shot.expect;
  if (!want) return null;
  const subject = want.selector
    ? page.locator(want.selector).first()
    : page.getByText(want.text, { exact: false }).first();

  let box = null;
  try {
    await subject.waitFor({ state: "visible", timeout: 10_000 });
    box = await subject.boundingBox();
  } catch {
    return { reason: "not on the page", want: want.selector ?? want.text };
  }
  if (!box)
    return {
      reason: "on the page but not rendered",
      want: want.selector ?? want.text,
    };

  const frame = await captureFrame(page, shot);
  if (!frame) return null;
  const inside =
    box.x >= frame.x - 1 &&
    box.y >= frame.y - 1 &&
    box.x + box.width <= frame.x + frame.width + 1 &&
    box.y + box.height <= frame.y + frame.height + 1;
  return inside
    ? null
    : {
        reason: "outside the captured frame",
        want: want.selector ?? want.text,
        box: `${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)}`,
        frame: `${Math.round(frame.x)},${Math.round(frame.y)} ${Math.round(frame.width)}x${Math.round(frame.height)}`,
      };
}

/** The rectangle the screenshot will cover, in boundingBox() coordinates. */
async function captureFrame(page, shot) {
  if (shot.selector) {
    return await page.locator(shot.selector).first().boundingBox();
  }
  return await page.evaluate((isFullPage) => {
    if (isFullPage) {
      return {
        x: 0,
        y: 0,
        width: document.documentElement.scrollWidth,
        height: document.documentElement.scrollHeight,
      };
    }
    // boundingBox() is relative to the viewport, not the document, so a
    // viewport shot's frame starts at 0,0 however far the page is scrolled.
    // Offsetting it by the scroll position failed every shot that scrolls its
    // subject into view.
    return {
      x: 0,
      y: 0,
      width: window.innerWidth,
      height: window.innerHeight,
    };
  }, Boolean(shot.fullPage));
}

async function detectEmptyState(page, selector) {
  // Scan what the image will actually contain. A clipped shot pictures one
  // section, and scanning the whole page around it flags copy that is nowhere
  // in the screenshot.
  // Not caught, for the reason `pageText` records: "" matches no empty-state
  // pattern, so a failed read of the clipped region reported the region as
  // populated.
  const text = selector
    ? await page.locator(selector).first().innerText()
    : await pageText(page);

  // Match per line, and only on lines short enough to be the message itself.
  // Scanning the whole blob matches prose that happens to contain the phrase:
  // the account security tab reads "These are optional — nothing here is
  // required for membership", which held back a perfectly good screenshot of
  // the Privacy Choices section. Scoping to `selector` was the previous
  // mitigation, but a fullPage shot has no selector to scope to, so the guard
  // has to hold on the text itself.
  const options = await optionLabels(page);
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > EMPTY_STATE_MAX_LINE) continue;
    if (options.has(trimmed)) continue;
    const match = trimmed.match(EMPTY_STATE);
    if (match) return match[0].trim();
  }
  return null;
}

async function signIn(page, credentials) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: "domcontentloaded" });
  await settle(page);
  await page
    .getByLabel(/username|email/i)
    .first()
    .fill(credentials.username);
  await page
    .getByLabel(/password/i)
    .first()
    .fill(credentials.password);
  await page
    .getByRole("button", { name: /sign in|log ?in/i })
    .first()
    .click();
  // An account enrolled in two-factor stays on /login and shows the code step
  // instead of leaving it, so wait for whichever happens first.
  await page.waitForFunction(
    () =>
      !window.location.pathname.startsWith("/login") ||
      document.querySelector("#mfa-code") !== null,
    null,
    { timeout: 30_000 },
  );
  if (new URL(page.url()).pathname.startsWith("/login")) {
    await enterAuthenticatorCode(page, credentials);
  }
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  await settle(page);
}

/**
 * The administrator's authenticator secret, read once from where the seeder
 * stores it (see "The administrator's two-factor secret" in README.md).
 */
let adminTotpSecret;
function adminSecret() {
  if (adminTotpSecret === undefined) adminTotpSecret = readAdminTotpSecret();
  return adminTotpSecret;
}

// The server accepts each time-step once per account, and the light and dark
// contexts of one account sign in back to back, so the second must not reuse
// the first one's step. Kept per account: two different accounts may share one.
const lastTotpStep = new Map();

async function freshTotpCode(page, secret, username) {
  let step = totpStep();
  const last = lastTotpStep.get(username) ?? -1;
  if (step <= last) {
    step = last + 1;
    const waitMs = step * TOTP_PERIOD_SECONDS * 1000 - Date.now() + 1000;
    await page.waitForTimeout(Math.max(0, waitMs));
  }
  lastTotpStep.set(username, step);
  return totpForStep(secret, step);
}

/**
 * Complete the login page's code step for the administrator, or for a member
 * the seeder enrolled and stored a secret for (`ENROLLED_MEMBER_USERNAMES`).
 *
 * A first refusal is expected now and then: the seeder (or another capture)
 * may have spent the current step moments earlier. The next step's code is
 * tried once; a second refusal means the stored secret is wrong.
 */
async function enterAuthenticatorCode(page, credentials) {
  // Neither of these is cured by signing in again, so `login` must not retry.
  const isAdmin = credentials === DEMO_CREDENTIALS;
  const secret = isAdmin
    ? adminSecret()
    : readMemberTotpSecret(credentials.username);
  if (!isAdmin && !secret) {
    throw Object.assign(
      new Error(
        `${credentials.username} asked for a two-factor code and the seeder ` +
          "stored no secret for it; run seed_demo_data.py, whose " +
          '"capture member two-factor" step enrols the capture accounts',
      ),
      { noRetry: true },
    );
  }
  if (!secret) {
    throw Object.assign(
      new Error(
        `${credentials.username} is enrolled in two-factor but no secret is ` +
          'available — see "The administrator\'s two-factor secret" in ' +
          "scripts/screenshots/README.md",
      ),
      { noRetry: true },
    );
  }
  const field = page.locator("#mfa-code");
  const verify = page.getByRole("button", { name: /^verify$/i });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await field.fill(await freshTotpCode(page, secret, credentials.username));
    // Read the verdict off the response rather than the page: a refusal's
    // alert from the first attempt is still on screen when the second is
    // submitted, so the page alone cannot say which attempt it belongs to.
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url().includes("/api/v1/auth/mfa/login") &&
          r.request().method() === "POST",
        { timeout: 30_000 },
      ),
      verify.click(),
    ]);
    const verdict = codeStepVerdict(response.status());
    if (verdict === "ok") return;
    if (verdict === "throttled") {
      // The limiter answered before the code was checked, so no attempt was
      // spent on the account; `login` waits out the window and signs in again.
      throw Object.assign(
        new Error(`the code step for ${credentials.username} was rate-limited`),
        { throttled: true },
      );
    }
  }
  // Not retried by `login`: each refused code counts toward the account
  // lockout, and signing in again would only spend two more.
  throw Object.assign(
    new Error(
      `the stored two-factor secret was refused twice for ${credentials.username}`,
    ),
    { noRetry: true },
  );
}

/**
 * Browser contexts, created on demand and reused.
 *
 * A shot picks its context with `auth` and `theme`. They have to be separate
 * contexts rather than one page that signs in and out, because cookies are
 * per-context: clearing them mid-run to swap users would silently invalidate
 * every later shot's session, and `colorScheme` is fixed when the context is
 * created.
 *
 * Created lazily and keyed by the combination, so a run that needs no member
 * session never pays for that login — which matters because `--only` runs are
 * the common case while iterating on one guide.
 */
/**
 * How long a signed-in context may sit unused before it is signed in afresh.
 *
 * The backend ends a session after HIPAA_SESSION_TIMEOUT_MINUTES (15) of
 * inactivity. The administrator's context is used by most shots and never goes
 * quiet that long, but the officer accounts are used by a handful each, spread
 * over a two-hour run: by their next shot the session had lapsed, the app sent
 * them to /login, and fifteen shots in one run failed with "route did not
 * land". Under the timeout, with room for one slow shot.
 */
const SESSION_IDLE_LIMIT_MS = 12 * 60 * 1000;

function makeSessions(browser, baseOptions) {
  const cache = new Map();

  return {
    async pageFor(shot) {
      const auth = shot.auth || "admin";
      const theme = shot.theme || "light";
      const key = `${auth}:${theme}`;

      const cached = cache.get(key);
      if (cached && Date.now() - cached.lastUsed < SESSION_IDLE_LIMIT_MS) {
        cached.lastUsed = Date.now();
        return cached.page;
      }
      if (cached) {
        await cached.page.context().close();
        cache.delete(key);
      }

      const context = await browser.newContext({
        ...baseOptions,
        colorScheme: theme === "dark" ? "dark" : "light",
      });
      const page = await context.newPage();

      if (auth === "admin") {
        await login(page, DEMO_CREDENTIALS);
      } else if (auth === "member") {
        // A deliberately ordinary member: no training.manage, no officer
        // position. Shots that picture what a member sees have to be taken as
        // one, because the officer view of the same route is a different page.
        await login(page, DEMO_MEMBER_CREDENTIALS);
      } else if (auth === "second-member") {
        // Another ordinary member, for states the demo member cannot hold at
        // the same time as the ones other shots photograph.
        await login(page, DEMO_SECOND_MEMBER_CREDENTIALS);
      } else if (auth === "secretary") {
        // Holds legal.propose and nothing that can publish. Used where the
        // *absence* of a control is the subject: an admin capture of the same
        // screen shows it working and teaches the opposite.
        await login(page, DEMO_SECRETARY_CREDENTIALS);
      } else if (auth === "forwardee") {
        // Reaches one suggestion through a forward and reviews no box, so the
        // Review tab shows what a forward recipient sees and nothing more.
        await login(page, DEMO_FORWARDEE_CREDENTIALS);
      } else if (auth === "treasurer") {
        // Runs the approval chains and raised none of the seeded requests, so
        // the Approve controls separation of duties hides from the
        // administrator are on screen.
        await login(page, DEMO_TREASURER_CREDENTIALS);
      } else if (auth === "compliance") {
        // The Compliance box's only reviewer. The secretary reviews every
        // other seeded box but not this one.
        await login(page, DEMO_COMPLIANCE_CREDENTIALS);
      } else if (auth === "gearless") {
        // Holds nothing, borrows nothing and has asked for nothing, so My
        // Issued Gear shows a member's empty page rather than the demo
        // member's full one.
        await login(page, DEMO_GEARLESS_CREDENTIALS);
      } else if (auth === "trainingofficer") {
        // Holds the Training Officer position, which is what a new training
        // submission prompts in the inbox.
        await login(page, DEMO_TRAINING_OFFICER_CREDENTIALS);
      } else if (auth === "evaluation-member") {
        await login(page, DEMO_EVALUATION_MEMBER_CREDENTIALS);
      } else if (auth === "mfagrace") {
        // Privileged and deliberately not enrolled in two-step sign-in, for
        // the grace-period banner and the password step-up box.
        await login(page, DEMO_MFA_GRACE_CREDENTIALS);
      } else if (auth === "onleave") {
        // A member whose leave is in progress today, for "Your leave".
        await login(page, DEMO_ON_LEAVE_CREDENTIALS);
      } else if (auth === "admin-unconfirmed") {
        // The administrator in a session of its own, which nothing confirms.
        // Shots on the admin session step up whenever the server asks, and
        // for ten minutes after that a switch needing confirmation saves at
        // once instead of opening the Confirm it's you box it pictures.
        await login(page, DEMO_CREDENTIALS);
      } else if (auth === "shiftofficer") {
        // Runs a shift without scheduling.manage, for the close-out row lock.
        await login(page, DEMO_SHIFT_OFFICER_CREDENTIALS);
      } else if (auth !== "anonymous") {
        throw new Error(`unknown auth mode '${auth}' on shot ${shot.id}`);
      }

      cache.set(key, { page, lastUsed: Date.now() });
      return page;
    },
  };
}

/**
 * Sign in, retrying a slow first attempt.
 *
 * The Vite dev server compiles on first request, so the navigation right after
 * a frontend restart can exceed the 30s timeout while the app is merely slow
 * rather than broken. Failing there aborts the whole run before a single shot
 * is taken — an hour of capture lost to a cold cache. The second attempt hits
 * a warm bundle and succeeds.
 */
async function login(page, credentials) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await signIn(page, credentials);
      break;
    } catch (error) {
      if (error.noRetry) throw error;
      // The sign-in limiter counts every attempt from this address, and a
      // second capture or seeder running against the same backend spends the
      // same allowance. A refusal says so on the page; waiting out its window
      // is cheaper than losing the run.
      const throttled =
        error.throttled ||
        (await page
          .getByText(/too many/i)
          .first()
          .isVisible()
          .catch(() => false));
      if (attempt >= (throttled ? 6 : 2)) throw error;
      console.log(
        `  … login attempt ${attempt + 1} ${throttled ? "rate-limited" : "timed out"}, retrying`,
      );
      if (throttled) await page.waitForTimeout(65_000);
    }
  }

  // An account the administrator created is flagged to change its password at
  // first sign-in, and the app redirects it into that flow — where every shot
  // would picture the same change-password form. The seeder clears the flag for
  // the accounts the manifest signs in as; failing loudly here beats capturing
  // twenty screenshots of a password prompt. Checked outside the retry: a set
  // flag is a seed-data problem, and signing in twice more will not clear it.
  if (/change-password|force-password/i.test(page.url())) {
    throw new Error(
      `${credentials.username} is being forced to change its password — ` +
        "re-run seed_demo_data.py, which clears that flag for the demo accounts",
    );
  }
}

/**
 * Write the report, merging a `--only` run into what is already there.
 *
 * The applier reads this file to decide which placeholders to fill, so a
 * narrow re-capture that replaced it would silently drop every other shot from
 * the next apply — the images stay on disk and the placeholders stay open,
 * which looks like the applier failing rather than the report being partial.
 */
async function writeReport(results) {
  const path = resolve(HERE, "capture-report.json");
  let merged = results;
  if (only) {
    let previous = [];
    try {
      previous = JSON.parse(await readFile(path, "utf8"));
    } catch {
      previous = [];
    }
    const fresh = new Set(results.map((r) => r.id));
    merged = [...previous.filter((r) => !fresh.has(r.id)), ...results];
  }
  await writeFile(path, `${JSON.stringify(merged, null, 2)}\n`);
}

function resolveChromium() {
  if (process.env.PLAYWRIGHT_CHROMIUM_PATH) {
    return process.env.PLAYWRIGHT_CHROMIUM_PATH;
  }
  const pool = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (!pool) return undefined;
  const symlink = resolve(pool, "chromium");
  return existsSync(symlink) ? symlink : undefined;
}

async function main() {
  const shots = SHOTS.filter(
    (shot) => !only || only.some((prefix) => shot.id.startsWith(prefix)),
  );
  const nativeRequested = headed && shots.some((shot) => shot.nativePopup);
  const hasX11 = Boolean(process.env.DISPLAY);
  let desktop = false;
  if (nativeRequested && hasX11) {
    try {
      await run("import", ["-version"]);
      desktop = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  await mkdir(OUTPUT_DIR, { recursive: true });
  if (shots.some((shot) => shot.wiki)) {
    await mkdir(WIKI_OUTPUT_DIR, { recursive: true });
  }

  // PLAYWRIGHT_CHROMIUM_PATH lets an environment that ships a pre-installed
  // Chromium (whose build number may not match this Playwright release) point
  // at it directly instead of downloading a second copy. When the browser pool
  // in PLAYWRIGHT_BROWSERS_PATH carries a version-agnostic `chromium` symlink,
  // use it without being asked — bumping @playwright/test otherwise breaks
  // capture on every such machine until someone sets the variable by hand.
  const executablePath = resolveChromium();
  const browser = await chromium.launch({
    headless: !headed,
    ...(desktop ? { args: ["--kiosk"] } : {}),
    ...(executablePath ? { executablePath } : {}),
  });
  const contextOptions = {
    viewport: DESKTOP,
    // 1x, not 2x: a 1440px-wide capture is already legible in the guides, and
    // retina captures tripled the repository weight for no readability gain.
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "reduce",
  };

  // Signed-out pages (login, SSO, password reset), the member view and the
  // dark-mode shots each need their own context; `sessions` builds them on
  // first use. Clearing cookies in a shared one would silently break every
  // later shot.
  const sessions = makeSessions(browser, contextOptions);

  const results = [];
  for (const shot of shots) {
    const outputDir = shot.wiki ? WIKI_OUTPUT_DIR : OUTPUT_DIR;
    const target = resolve(outputDir, `${shot.id}.png`);
    // The capture is written beside the image, and moved over it only once
    // every check below has passed. Writing straight to `target` meant a shot
    // rejected for an out-of-frame subject, an error page or a crash had
    // already replaced the committed image with the very frame it rejected,
    // and a whole run left dozens of those behind with nothing to say so.
    const pending = resolve(outputDir, `${shot.id}.capturing.png`);

    // Some states cannot exist in a seeded department — a first-run prompt is
    // gone the moment the thing it prompts for is seeded, and an empty-state
    // screen is the absence of seed data, not a shape of it. Those images come
    // from a fixture-driven harness instead. Skipping is the point: this loop
    // would otherwise capture the *populated* page under the same filename and
    // overwrite a correct picture with a wrong one on every run, silently,
    // because the capture itself succeeds.
    if (shot.capturedElsewhere || (shot.nativePopup && !desktop)) {
      const capturedElsewhere = shot.capturedElsewhere || "a headed X11 session with ImageMagick import (see screenshot README)";
      results.push({
        id: shot.id,
        status: "skipped",
        file: `${shot.id}.png`,
        doc: shot.doc,
        line: shot.line,
        anchor: shot.anchor,
        alt: shot.alt,
        capturedElsewhere,
      });
      console.log(
        `  = ${shot.id} (captured elsewhere: ${capturedElsewhere})`,
      );
      continue;
    }

    const page = await sessions.pageFor(shot);
    try {
      await page.setViewportSize(viewportFor(shot));
      // One page is reused for every shot of a given auth mode, so anything a
      // prepare step writes to localStorage outlives its own shot. The
      // navigation layout is the one that bites: 08-62 switches the app to the
      // top bar to photograph it, and without this every admin shot captured
      // after it rendered with the top bar instead of the default sidebar —
      // silently, and dependent on manifest order. Clearing the key restores
      // AppLayout's own `|| 'left'` seed.
      //
      // Since 2026-09-11 the layout is a department setting and /auth/branding
      // has the last word — AppLayout overwrites both its state and this key
      // with whatever branding returns. So this clear now only governs the
      // FIRST paint, before that fetch resolves. It is still worth doing (it
      // stops a leftover `top` painting a frame the shot might catch), but it
      // is no longer what decides the layout: 08-62 mocks branding for that.
      await page
        .evaluate(() => localStorage.removeItem("navigationLayout"))
        .catch(() => {});
      // Route mocks outlive their shot the same way, and since the layout
      // moved to /auth/branding they are what actually leaked it: 08-62's
      // branding mock stayed on the reused page and put every later admin
      // shot in the top bar — 400 pages in one run, each 21px too wide.
      // Dropping every route before the next shot installs its own makes a
      // mock last exactly one shot, whatever manifest order does. Not caught:
      // if the mocks cannot be dropped, the next shot could inherit one, so
      // the shot must fail rather than photograph whatever leaked.
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // The pointer outlives its shot too. A shot that clicks a tab leaves
      // the mouse over it, and the next shot on the same page renders that
      // spot in its hover state: 08-34 came back with the Officers tab lit
      // because 08-37 had just clicked it. (0, 0) is where a fresh page
      // starts, so every shot begins from the state the first one saw.
      await page.mouse.move(0, 0);
      if (shot.beforeNavigate) {
        // Install route mocks before the first document request. This is used
        // sparingly for provider-controlled configuration states (for example,
        // showing both SSO choices without committing real OAuth secrets to the
        // demo database). A prepare step is too late because the page fetches
        // that configuration while mounting.
        await shot.beforeNavigate(page);
      }
      await page.goto(`${BASE_URL}${shot.route}`, {
        waitUntil: "domcontentloaded",
      });
      await settle(page);
      // Before the prepare step, so a prepare that navigates on purpose is not
      // mistaken for the app bouncing us. `landsOn` is for a route that
      // redirects by design -- SchedulingSettingsRedirect forwards the old
      // `?tab=` contract to a section route, and that is correct behaviour.
      const wrongPathname = detectWrongPathname(page, shot.route);
      if (wrongPathname && wrongPathname.landed !== shot.landsOn) {
        throw new Error(
          `route did not land: asked for ${wrongPathname.asked}, ` +
            `the app served ${wrongPathname.landed}`,
        );
      }
      if (shot.prepare) {
        // The second argument gives a prepare step a signed-in page to look
        // things up with. A signed-out shot still needs ids the seeder minted
        // per run — the public form's slug, for instance — and its own context
        // has no session to ask the API with.
        await shot.prepare(page, {
          lookupPage: () => sessions.pageFor({ id: shot.id, auth: "admin" }),
        });
        await settle(page);
      }
      // Hide the skip-to-main link before shooting.
      //
      // It is `position: fixed` at `top: -24rem` — off-screen until focused,
      // and a reader never sees it. But a full-page screenshot is stitched
      // from several viewport captures, and a fixed element is painted into
      // each stitch at its *document* offset, so "24rem above the viewport"
      // lands 24rem above whatever scroll position that stitch used: the link
      // appeared in the middle of the finished image, over real content.
      //
      // Not a focus problem — `boundingBox()` reports it off-screen the whole
      // time — so blurring does not help. Hiding the one element that is
      // already invisible to a user makes the image more faithful, not less.
      await page.locator(".skip-to-main").evaluateAll((links) => {
        for (const link of links) link.style.setProperty("display", "none", "important");
      });

      // Same stitching problem, same fix, for the phone's bottom navigation.
      //
      // It is `position: fixed` at the bottom of the viewport, so on a full-page
      // capture it is painted into the first stitch at its document offset and
      // ends up floating across the middle of the finished image, over real
      // content -- 10-04-mobile-dashboard had it sitting under "Grant deadlines"
      // with 3000px of page below it.
      //
      // A stitched image cannot place a viewport-pinned bar correctly at all:
      // there is no single position in a 3620px-tall picture that means "pinned
      // to the bottom of the screen". Hiding it is the honest option, and the
      // bar has its own dedicated capture (10-12-mobile-bottom-nav), which is
      // not full-page and so still shows it.
      if (shot.fullPage) {
        await page.addStyleTag({
          content: 'nav[aria-label="Primary"] { display: none !important; }',
        });
      }

      const clip = shot.selector
        ? await page.locator(shot.selector).first()
        : null;
      if (shot.nativePopup) {
        await page.bringToFront();
        const select = page.locator(shot.nativePopup);
        await select.focus();
        await page.keyboard.press("Alt+ArrowDown");
        for (const key of shot.nativePopupKeys ?? []) await page.keyboard.press(key);
        await page.waitForTimeout(500);
        await run("import", ["-window", "root", "png:" + pending]);
        await page.keyboard.press("Escape");
      } else if (clip) {
        await clip.screenshot({ path: pending });
      } else {
        if (shot.fullPage) {
          // Return to the top first. A prepare step that clicks something far
          // down the page leaves the window scrolled, and a full-page shot is
          // stitched from viewport captures with fixed elements painted at the
          // scroll offset in force — which drops the fixed sidebar into the
          // middle of the image. Same mechanism as the skip-link above.
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(250);
        }
        await page.screenshot({
          path: pending,
          fullPage: Boolean(shot.fullPage),
        });
      }
      await optimize(pending);
      const outOfFrame = await detectSubjectOutOfFrame(page, shot);
      if (outOfFrame) {
        throw new Error(
          `the shot's subject (${outOfFrame.want}) is ${outOfFrame.reason}` +
            (outOfFrame.box
              ? ` — subject at ${outOfFrame.box}, frame ${outOfFrame.frame}`
              : ""),
        );
      }
      const emptyState = shot.allowEmptyState
        ? null
        : await detectEmptyState(page, shot.selector);
      if (await detectCrash(page)) {
        throw new Error("page hit the ErrorBoundary — the app crashed here");
      }
      const pageError = await detectPageError(page);
      // `allowPageError` names one exact phrase the pattern mistakes for an
      // error on that screen; anything else it matches still fails the shot.
      if (pageError && pageError !== shot.allowPageError) {
        throw new Error(`page rendered an error: "${pageError}"`);
      }
      const overflow = await detectHorizontalOverflow(page);
      // An empty state is recorded as captured but never applied, so it may
      // fill a placeholder that has no image yet. It must not replace one that
      // exists: that image was taken against richer data than this run had.
      const keptExisting = Boolean(emptyState) && existsSync(target);
      if (keptExisting) {
        await rm(pending, { force: true });
      } else {
        await rename(pending, target);
      }
      results.push({
        id: shot.id,
        status: "ok",
        file: `${shot.id}.png`,
        doc: shot.doc,
        line: shot.line,
        anchor: shot.anchor,
        alt: shot.alt,
        ...(emptyState ? { emptyState } : {}),
        ...(keptExisting ? { keptExisting: true } : {}),
        ...(overflow ? { horizontalOverflow: overflow } : {}),
        ...(shot.holdBack ? { holdBack: shot.holdBack } : {}),
      });
      console.log(
        `  ${emptyState ? "~" : "+"} ${shot.id}${emptyState ? ` (empty: "${emptyState}"${keptExisting ? "; existing image kept" : ""})` : ""}`,
      );
      if (overflow) {
        console.log(
          `      scrolls sideways: ${overflow.scrollWidth}px in a ${overflow.clientWidth}px viewport` +
            (overflow.culprits.length
              ? ` — widest: ${overflow.culprits.join(", ")}`
              : ""),
        );
      }
    } catch (error) {
      await rm(pending, { force: true });
      results.push({
        id: shot.id,
        status: "failed",
        error: String(error).split("\n")[0],
      });
      console.log(`  ! ${shot.id}: ${String(error).split("\n")[0]}`);
    } finally {
      if (shot.cleanup) {
        // Undo state a prepare step PERSISTED, so a shot that has to write to
        // the database is self-contained. Manifest order is not a safe place
        // to put that undo: `--only <id>` is a documented workflow, so the
        // later shot that would have tidied up may never run, and the leftover
        // then shows up in whatever is captured next.
        //
        // In a `finally` because a shot that fails half-way has still done
        // whatever its prepare step managed before failing.
        try {
          await shot.cleanup(page);
        } catch (error) {
          const detail = String(error).split("\n")[0];
          console.log(`      cleanup after ${shot.id} failed: ${detail}`);

          // A cleanup that threw means the persisted state is probably still
          // there — the pins this shot created are still on the account. Only
          // logging it left the result `ok` and the exit code 0, so the report
          // claimed a stateful shot had tidied up when it had not, and the
          // leftovers turned up in whatever ran next with nothing to explain
          // them. Demote the result instead.
          //
          // An existing failure is preserved rather than overwritten: the
          // capture error is what a reader needs, and the cleanup very likely
          // failed for the same reason.
          const result = results.find((r) => r.id === shot.id);
          if (result && result.status === "ok") {
            result.status = "failed";
            result.error = `cleanup failed: ${detail}`;
          }
        }
      }
    }
  }

  await writeReport(results);
  await browser.close();

  const failed = results.filter((r) => r.status === "failed");
  const skipped = results.filter((r) => r.status === "skipped");
  const empty = results.filter((r) => r.emptyState);
  const overflowing = results.filter((r) => r.horizontalOverflow);
  console.log(
    `\n${results.length - failed.length - skipped.length}/${results.length - skipped.length} screenshots captured.`,
  );
  if (skipped.length) {
    console.log(
      `${skipped.length} left alone (captured elsewhere): ` +
        skipped.map((r) => r.id).join(", "),
    );
  }
  if (empty.length) {
    console.log(
      `${empty.length} show an empty state and need richer seed data before they can be applied.`,
    );
  }
  // Reported, not fatal: an overflowing page still captures, and the shot is
  // usually the fastest way to see what is sticking out. Failing the run would
  // block documentation on an unrelated layout bug.
  if (overflowing.length) {
    console.log(
      `${overflowing.length} page(s) scroll sideways at the width they were shot: ` +
        overflowing.map((r) => r.id).join(", "),
    );
  }
  if (failed.length) {
    process.exitCode = 1;
  }
}

await main();
