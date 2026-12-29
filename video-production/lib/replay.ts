import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { Page, Response, Route } from "@playwright/test";

import { DEV_SERVER, VIDEO_ROOT } from "./recorder";

/**
 * Real API answers for a capture, recorded once and replayed on every render.
 *
 * Most captures mock the API by hand. The outreach guides walk a request
 * through a dozen screens that all read each other's work, so their answers
 * are recorded from the real backend over an invented department
 * (demo/seed_outreach.py) and kept beside the capture as api.json. A render
 * then needs no backend, like every other guide.
 *
 * Recording (VIDEO_RECORD_API=1, with a backend behind the dev server) passes
 * each call through and keeps the answer. Replaying gives it back. An answer is
 * filed under who is signed in, the method and the URL, and numbered by how
 * many writes had finished when it was asked for, because the same list reads
 * differently after a write. A call the recording never saw fails the capture,
 * naming it, rather than leaving a blank card in the video.
 *
 * The browser's date is fixed at the moment of the recording in both modes, so
 * "4 days ago" stays true and URLs that carry a date still match.
 */

interface Answer {
  /** How many writes had finished when this was asked for. */
  after: number;
  status: number;
  type: string;
  /** Position in `bodies`; identical answers are stored once. */
  body: number;
  headers?: Record<string, string>;
}

interface Recording {
  recordedAt: string;
  answers: Record<string, Answer[]>;
  bodies: string[];
}

export const RECORDING = process.env.VIDEO_RECORD_API === "1";
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Background calls no screen shows. Answered here, never recorded. */
const BACKGROUND =
  /\/api\/v1\/(errors|error-logs|analytics|platform-analytics|auth\/refresh|auth\/session-settings\/ping)/;

export interface Department {
  /** Sign in as somebody else, or as nobody. Call off camera, then navigate. */
  signInAs: (username: string | null) => Promise<void>;
  /**
   * Say that something changed on the server without the page asking for it, so
   * what a list answered before and what it answers after are told apart.
   */
  changed: () => void;
  /** Save the recording, or fail on a call it did not hold. Call last. */
  done: () => void;
}

/** What a recorded private link is called in the repository. */
const PRIVATE_LINK = "demo-applicant-link";

/** The private link to open: the real one while recording, its stand-in after. */
export const privateLink = (): string => {
  const link = process.env.VIDEO_PRIVATE_LINK;
  if (RECORDING && !link)
    throw new Error("set VIDEO_PRIVATE_LINK to the link being recorded");
  return RECORDING && link ? link : PRIVATE_LINK;
};

/**
 * Where the department's own website appears to live. The backend writes its
 * pages; the web server in front of it gives them their own address, which a
 * capture does not have, so its requests are sent there from here.
 */
export const WEBSITE = "https://www.oakville-fire.invalid";
const BACKEND = process.env.VITE_BACKEND_URL || "http://localhost:3001";

/**
 * A link a seeder already spelled in plain words, such as `guest-guest-1`. Its
 * guide opens it by that name, so a replay finds it only if it is kept.
 */
const PLAIN_WORDS = /^[a-z]+(?:-[a-z]+)*-\d+$/;

/**
 * Give each status-link token, guest sign-in token, event check-in code and
 * suggestion follow-up key a readable name, in the answers and in the URLs that
 * carry it. A random one reads as a leaked secret to the repository's scan, and
 * a filmed follow-up key opens its thread.
 */
function plainTokens(json: string): string {
  // A signed link nobody but its owner should have, named by whoever records.
  const link = process.env.VIDEO_PRIVATE_LINK;
  if (link) json = json.replaceAll(link, PRIVATE_LINK);
  const rename = (text: string, field: RegExp, name: string) => {
    const tokens = [...new Set([...text.matchAll(field)].map((found) => found[1] ?? ""))].filter(
      (token) => !PLAIN_WORDS.test(token),
    );
    return tokens.reduce((renamed, token, n) => renamed.replaceAll(token, `${name}-${n + 1}`), text);
  };
  const links = rename(json, /(?:(?:status|confirm)_)?token\\*":\\*"([\w.-]{20,})/g, "demo-status-link");
  const codes = rename(links, /(?:check_in_code|nfc_tag_key)\\*":\\*"([\w-]{20,})/g, "demo-check-in-code");
  return rename(codes, /follow_?up_?key\\*":\\*"([\w-]{20,})/gi, "demo-follow-up-key");
}

/**
 * A demo account that manages people or health records has not set up two-step
 * sign-in, since a recording cannot answer for a code. Its real counterpart
 * has, so the reminder to set it up is left out of every screen.
 */
function signedInWithTwoSteps(path: string, body: Buffer): Buffer {
  if (!path.endsWith("/auth/me")) return body;
  const me = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
  return Buffer.from(JSON.stringify({ ...me, mfa_grace_ends_at: null }));
}

/** The recorded drawing of the same page whose form differs least from the one in `key`. */
function nearestDrawing(recording: Recording, key: string): Recording["answers"][string] | undefined {
  const parse = (text: string) => {
    const at = text.indexOf("{");
    const { page, settings } = JSON.parse(text.slice(at)) as { page: string; settings: Record<string, unknown> };
    return { asked: text.slice(0, at), page, settings };
  };
  const wanted = parse(key);
  let best: { differing: number; list: Recording["answers"][string] } | undefined;
  for (const [candidate, list] of Object.entries(recording.answers)) {
    if (!candidate.startsWith(wanted.asked)) continue;
    const drawn = parse(candidate);
    if (drawn.page !== wanted.page) continue;
    const differing = Object.entries(wanted.settings).filter(([name, value]) => drawn.settings[name] !== value).length;
    if (!best || differing < best.differing) best = { differing, list };
  }
  return best?.list;
}

/** Answer the page's API calls for guide `id`. Call before the first navigation. */
export async function department(
  page: Page,
  id: string,
  username: string | null,
): Promise<Department> {
  const file = join(VIDEO_ROOT, "guides", id, "api.json");
  if (!RECORDING && !existsSync(file))
    throw new Error(
      `no recording at ${file}; see "Recorded guides" in README.md`,
    );
  // A recording made at night would otherwise film a visit logged at 2 AM.
  const filmedAt = process.env.VIDEO_RECORD_AT;
  const recording: Recording = RECORDING
    ? { recordedAt: (filmedAt ? new Date(filmedAt) : new Date()).toISOString(), answers: {}, bodies: [] }
    : (JSON.parse(readFileSync(file, "utf8")) as Recording);
  const bodyIndex = new Map<string, number>();
  const missing = new Set<string>();
  let who = username ?? "public";
  let writes = 0;

  await page.clock.setFixedTime(new Date(recording.recordedAt));
  await page.addInitScript(() => {
    if (sessionStorage.getItem("video_signed_out") === "1")
      localStorage.removeItem("has_session");
    else localStorage.setItem("has_session", "1");
  });

  const authenticate = async (name: string | null) => {
    who = name ?? "public";
    await page.context().clearCookies();
    if (page.url().startsWith(DEV_SERVER)) {
      await page.evaluate(
        (out) => sessionStorage.setItem("video_signed_out", out),
        name ? "0" : "1",
      );
    }
    if (name && RECORDING) {
      const answer = await page.request.post(
        `${DEV_SERVER}/api/v1/auth/login`,
        {
          data: {
            username: name,
            password: process.env.SCREENSHOT_ADMIN_PASSWORD ?? "",
          },
        },
      );
      if (!answer.ok())
        throw new Error(
          `could not sign in as ${name}: ${answer.status()} ${await answer.text()}`,
        );
      if (((await answer.json()) as { mfa_required?: boolean }).mfa_required) {
        throw new Error(
          `${name} needs a two-factor code; film an account without one`,
        );
      }
    }
    // Writes read the CSRF token from this cookie; a replay only needs one there.
    if (name && !RECORDING)
      await page
        .context()
        .addCookies([{ name: "csrf_token", value: "replay", url: DEV_SERVER }]);
  };

  const keep = async (
    key: string,
    after: number,
    answer: Pick<Response, "status" | "headers" | "body">,
  ) => {
    const headers = answer.headers();
    const type = headers["content-type"] ?? "application/json";
    const raw = await answer.body();
    const text = /json|text|csv|svg/.test(type)
      ? raw.toString("utf8")
      : `base64:${raw.toString("base64")}`;
    let body = bodyIndex.get(text);
    if (body === undefined) {
      body = recording.bodies.push(text) - 1;
      bodyIndex.set(text, body);
    }
    const list = (recording.answers[key] ??= []);
    const last = list.at(-1);
    if (last && last.body === body && last.status === answer.status()) return;
    const disposition = headers["content-disposition"];
    list.push({
      after,
      status: answer.status(),
      type,
      body,
      ...(disposition
        ? { headers: { "content-disposition": disposition } }
        : {}),
    });
  };

  const answerFrom = async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const website = url.origin === WEBSITE;
    if (BACKGROUND.test(url.pathname)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
      return;
    }
    const method = request.method();
    // The website editor posts its unsaved form to have a page drawn, which
    // changes nothing: it is asked for by what the form held, and is no write.
    const draws = url.pathname.endsWith("/public-site/draft-page");
    const isWrite = WRITES.has(method) && !draws;
    const key = `${website ? "website" : who} ${method} ${url.pathname}${url.search}${
      draws ? ` ${request.postData() ?? ""}` : ""
    }`;
    const after = writes;
    if (RECORDING) {
      const asked = url.pathname.startsWith("/api/")
        ? url.pathname
        : `/public-site${url.pathname}`;
      const answer = await route.fetch(
        website
          ? {
              url: `${BACKEND}${asked}${url.search}`,
              // As the web server says it: the pages' own links then start at
              // the root of the website's address.
              headers: { ...request.headers(), "x-public-site-mapped": "1" },
            }
          : {},
      );
      const body = signedInWithTwoSteps(url.pathname, await answer.body());
      // Changing who is signed in drops the cookies under a call still on its
      // way, and the server refuses it. The page it was for is being left, but
      // on replay the refusal would answer that page's next look, in view.
      const signedOutUnderIt =
        !website && !key.startsWith("public ") && answer.status() === 401;
      if (!signedOutUnderIt) {
        await keep(key, after, {
          status: () => answer.status(),
          headers: () => answer.headers(),
          body: () => Promise.resolve(body),
        });
      }
      if (isWrite) writes += 1;
      await route.fulfill({ response: answer, body });
      return;
    }
    // A picture asked for a moment sooner or later than when it was recorded
    // can hold a form nobody recorded; the one nearest it stands in.
    const list = recording.answers[key] ?? (draws ? nearestDrawing(recording, key) : undefined);
    if (!list) {
      missing.add(key);
      await route.fulfill({
        status: 404,
        contentType: "application/json",
        body: '{"detail":"not recorded"}',
      });
      return;
    }
    // The latest answer from no later than now. A call that slipped to the
    // other side of a write than it did when recorded takes the nearest one.
    const answer = [...list].reverse().find((a) => a.after <= after) ?? list[0];
    if (!answer) throw new Error(`empty recording for ${key}`);
    const text = recording.bodies[answer.body] ?? "";
    if (isWrite) writes += 1;
    await route.fulfill({
      status: answer.status,
      headers: { "content-type": answer.type, ...answer.headers },
      body: text.startsWith("base64:")
        ? Buffer.from(text.slice(7), "base64")
        : text,
    });
  };
  await page.route(/\/api\//, answerFrom);
  await page.route(`${WEBSITE}/**`, answerFrom);
  // Live updates have nothing to say here, and an unanswered socket retries.
  await page.routeWebSocket(/\/api\//, () => undefined);
  await authenticate(username);

  return {
    signInAs: authenticate,
    changed: () => {
      writes += 1;
    },
    done: () => {
      if (RECORDING) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(
          file,
          `${plainTokens(JSON.stringify(recording))}\n`,
        );
      } else if (missing.size > 0) {
        throw new Error(
          `calls with no recorded answer; record ${id} again:\n${[...missing].join("\n")}`,
        );
      }
    },
  };
}
