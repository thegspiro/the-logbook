import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";

const inbox = "http://127.0.0.1:18025";
const get = async (path) => {
  const response = await fetch(inbox + path);
  if (!response.ok) throw new Error(`Mailpit ${path}: HTTP ${response.status}`);
  return response.json();
};

const { messages } = await get("/api/v1/messages");
const message = messages.find(({ Subject }) => /Your appointment is scheduled.*at 9:30 AM/.test(Subject));
if (!message) throw new Error("No 9:30 AM screening confirmation in the local inbox");
const details = await get("/api/v1/message/" + encodeURIComponent(message.ID));
if (!details.Attachments.some((attachment) => attachment.FileName === "appointment.ics")) {
  throw new Error("The confirmation has no appointment.ics attachment");
}

const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1520 } });
  await page.goto(inbox);
  await page.getByText(message.Subject, { exact: true }).first().click();
  const attachment = page.locator(".attachment:visible").filter({ hasText: "appointment.ics" });
  await attachment.hover();
  await page.waitForFunction(() => document.querySelector(".attachment:hover .card-body")?.checkVisibility({ opacityProperty: true }));
  const body = page.frameLocator("iframe").first();
  await body.getByText("Open the Information Page", { exact: true }).waitFor();
  await body.getByText("Oakville Occupational Health", { exact: false }).first().waitFor();
  await page.screenshot({ path: fileURLToPath(new URL(
    "../../docs/training/images/13-14-screening-scheduled-email.png", import.meta.url,
  )) });
} finally {
  await browser.close();
}
