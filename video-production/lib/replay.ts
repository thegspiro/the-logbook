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
 * Give each status-link token a readable name, in the answers and in the URLs
 * that carry it. A random one reads as a leaked secret to the repository's scan.
 */
function plainTokens(json: string): string {
  const tokens = [
    ...new Set(
      [...json.matchAll(/status_token\\*":\\*"([\w-]{20,})/g)].map(
        (found) => found[1] ?? "",
      ),
    ),
  ];
  // A signed link nobody but its owner should have, named by whoever records.
  const link = process.env.VIDEO_PRIVATE_LINK;
  if (link) json = json.replaceAll(link, PRIVATE_LINK);
  return tokens.reduce(
    (text, token, n) => text.replaceAll(token, `demo-status-link-${n + 1}`),
    json,
  );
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
  const recording: Recording = RECORDING
    ? { recordedAt: new Date().toISOString(), answers: {}, bodies: [] }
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

  await page.route(/\/api\//, async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (BACKGROUND.test(url.pathname)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
      return;
    }
    const method = request.method();
    const key = `${who} ${method} ${url.pathname}${url.search}`;
    const after = writes;
    if (RECORDING) {
      const answer = await route.fetch();
      const body = signedInWithTwoSteps(url.pathname, await answer.body());
      await keep(key, after, {
        status: () => answer.status(),
        headers: () => answer.headers(),
        body: () => Promise.resolve(body),
      });
      if (WRITES.has(method)) writes += 1;
      await route.fulfill({ response: answer, body });
      return;
    }
    const list = recording.answers[key];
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
    if (WRITES.has(method)) writes += 1;
    await route.fulfill({
      status: answer.status,
      headers: { "content-type": answer.type, ...answer.headers },
      body: text.startsWith("base64:")
        ? Buffer.from(text.slice(7), "base64")
        : text,
    });
  });
  // Live updates have nothing to say here, and an unanswered socket retries.
  await page.routeWebSocket(/\/api\//, () => undefined);
  await authenticate(username);

  return {
    signInAs: authenticate,
    done: () => {
      if (RECORDING) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, `${plainTokens(JSON.stringify(recording))}\n`);
      } else if (missing.size > 0) {
        throw new Error(
          `calls with no recorded answer; record ${id} again:\n${[...missing].join("\n")}`,
        );
      }
    },
  };
}
