import { execFileSync } from "node:child_process";
import { join } from "node:path";

import type { FrameLocator, Locator, Page } from "@playwright/test";

import mail from "./membership-mail.json";
import { DEV_SERVER, VIDEO_ROOT, holdStill, settle } from "./recorder";
import { RECORDING } from "./replay";

/**
 * What the Membership Coordinator video (Script 24) needs beyond the recorder:
 * the invented Oakville department from demo/seed_membership.py, the days that
 * pass between one stage and the next, and small helpers for pointing at
 * things on screen.
 */

export const COORDINATOR = "nwhitfield";
export const CHIEF = "rdelgado";
export const SECRETARY = "skim";
export const MEMBER = "anovak";

const DRY_RUN = process.env.VIDEO_DRY_RUN === "1";

const escapeHtml = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/**
 * Let something happen away from the screen: a stage of the seed script when
 * recording, nothing on a render. Either way the page then makes one write,
 * because the recording files each answer by how many writes came before it, and
 * without one a list read before this and after it would be the same entry.
 */
export async function meanwhile(
  page: Page,
  ...stages: string[]
): Promise<void> {
  if (RECORDING) {
    for (const stage of stages) {
      execFileSync(
        "python3",
        [join(VIDEO_ROOT, "demo", "seed_membership.py"), stage],
        { stdio: "inherit" },
      );
    }
  }
  await page.evaluate(() =>
    fetch("/api/v1/video-meanwhile", { method: "POST" }).then(() => undefined),
  );
}

/** Load a page and leave it settled, with the side menu folded. Off camera. */
export async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  // The officers here have no two-factor device, since the capture has nothing
  // to answer a code with. A real department's would, and would not see this.
  await page.addStyleTag({
    content:
      '[role=status]:has(a[href="/account?tab=security"]){display:none!important}',
  });
  await settle(page);
  const fold = page.getByRole("button", { name: "Collapse navigation" });
  if (await fold.isVisible()) {
    await fold.click();
    await page.mouse.move(0, 0);
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.waitForTimeout(500);
  }
  // Nobody here is new to the job, so the dashboard's first-steps prompt goes.
  const orientation = page.getByRole("button", {
    name: "Dismiss orientation prompt",
  });
  if (await orientation.isVisible()) await orientation.click();
}

/**
 * Show the applicant's inbox with the welcome email open. The email is the one
 * the application sent for the demo department; the inbox around it is a plain
 * stand-in. Off camera.
 */
export async function inbox(page: Page, whose: string): Promise<void> {
  const { from, subject, html } = mail.welcome;
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Inbox</title><style>
    *{box-sizing:border-box}body{margin:0;height:100vh;display:grid;grid-template:64px 1fr/320px 1fr;font:16px Inter,system-ui,sans-serif;color:#0f172a;background:#e2e8f0}
    header{grid-column:1/3;display:flex;align-items:center;gap:14px;padding:0 24px;background:#1e293b;color:#fff;font-weight:600;font-size:19px}header span{font-weight:400;opacity:.8}
    nav{background:#fff;border-right:1px solid #cbd5e1}nav div{padding:16px 20px;background:#dbeafe;box-shadow:inset 4px 0 #1d4ed8}nav b,nav span{display:block}nav span{margin-top:5px;color:#334155}
    main{padding:20px 24px;min-width:0;display:flex;flex-direction:column}h1{font-size:22px;margin:0 0 14px}iframe{flex:1;width:100%;border:0;border-radius:10px;background:#fff}
    </style></head><body><header>Inbox<span>${escapeHtml(whose)}</span></header>
    <nav><div><b>${escapeHtml(from)}</b><span>${escapeHtml(subject)}</span></div></nav>
    <main><h1>${escapeHtml(subject)}</h1><iframe title="Email" sandbox="allow-same-origin" srcdoc="${escapeHtml(html)}"></iframe></main></body></html>`;
  await page.route("**/demo-inbox", (route) =>
    route.fulfill({ contentType: "text/html", body }),
  );
  await page.goto(`${DEV_SERVER}/demo-inbox`);
  await page.waitForTimeout(500);
  await page.unroute("**/demo-inbox");
}

/** A phone at phone width with a real page on its screen, and what stands beside it. */
async function phoneScene(
  page: Page,
  path: string,
  beside: string,
): Promise<FrameLocator> {
  const body = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Phone</title><style>
    *{box-sizing:border-box}body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;gap:90px;font:20px Inter,system-ui,sans-serif;color:#0f172a;background:linear-gradient(160deg,#f1f5f9,#cbd5e1)}
    #sign{width:460px;padding:34px;text-align:center;background:#fff;border-top:14px solid #991b1b;border-radius:12px;box-shadow:0 14px 36px rgba(15,23,42,.22)}
    h1{margin:0;font-size:34px;letter-spacing:-.02em}#sign p{margin:8px 0 22px;color:#334155}#sign b{display:block;margin-top:18px;font-size:26px}
    #phone{padding:13px;border-radius:48px;background:#0b1220;box-shadow:0 18px 50px rgba(15,23,42,.45)}
    #glass{width:410px;height:760px;border-radius:36px;overflow:hidden;background:#fff}iframe{display:block;width:100%;height:100%;border:0}
    </style></head><body>${beside}
    <div id="phone"><div id="glass"><iframe title="Phone" src="${escapeHtml(path)}"></iframe></div></div></body></html>`;
  await page.route("**/demo-phone", (route) =>
    route.fulfill({ contentType: "text/html", body }),
  );
  await page.goto(`${DEV_SERVER}/demo-phone`);
  await page.unroute("**/demo-phone");
  return page.frameLocator("iframe");
}

/** Show `path` on the applicant's own phone. Off camera. */
export const handset = (page: Page, path: string): Promise<FrameLocator> =>
  phoneScene(page, path, "");

/**
 * Show `path` on a guest's phone, beside the sign at the door it was scanned
 * from. The sign and its code are drawn, and the caller swaps in a decoy for
 * the code. Off camera.
 */
export async function guestPhone(
  page: Page,
  path: string,
  sign: { title: string; where: string },
): Promise<{ phone: FrameLocator; code: Locator }> {
  const phone = await phoneScene(
    page,
    path,
    `<div id="sign"><h1>${escapeHtml(sign.title)}</h1><p>${escapeHtml(sign.where)}</p>
    <div id="code"><svg width="300" height="300"></svg></div><b>Guests: scan to check in</b></div>`,
  );
  return { phone, code: page.locator("#code") };
}

/** Draw a ring around what is being named, until the next ring or `null`. */
export async function ring(page: Page, target: Locator | null): Promise<void> {
  await page.evaluate(() =>
    document.querySelectorAll("[data-video-ring]").forEach((r) => r.remove()),
  );
  if (!target) return;
  const box = await holdStill(target);
  if (!box) throw new Error("nothing to draw a ring around");
  await page.evaluate((b) => {
    const r = document.createElement("div");
    r.dataset.videoRing = "1";
    r.style.cssText =
      `position:fixed;left:${b.x - 6}px;top:${b.y - 6}px;width:${b.width + 12}px;height:${b.height + 12}px;` +
      "border:4px solid #f59e0b;border-radius:14px;z-index:2147483646;pointer-events:none;" +
      "box-shadow:0 0 0 3px rgba(255,255,255,.7);opacity:0;transition:opacity .25s";
    document.body.appendChild(r);
    requestAnimationFrame(() => (r.style.opacity = "1"));
  }, box);
  await page.waitForTimeout(300);
}

/** Hold for `seconds`, so the next action lands on its words. */
export const beat = (page: Page, seconds: number) =>
  page.waitForTimeout(DRY_RUN ? 50 : seconds * 1000);

/** Type at a speed a viewer can follow. */
export async function type(target: Locator, text: string): Promise<void> {
  await target.click();
  await target.fill("");
  await target.pressSequentially(text, { delay: DRY_RUN ? 0 : 35 });
}
