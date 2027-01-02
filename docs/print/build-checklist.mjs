/**
 * Prints docs/print/department-setup-checklist.html to the PDF the app serves
 * at /department-setup-checklist.pdf. Needs Playwright's Chromium:
 *
 *   node docs/print/build-checklist.mjs
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(
  new URL("../../frontend/package.json", import.meta.url),
);
const { chromium } = require("@playwright/test");

const source = new URL("./department-setup-checklist.html", import.meta.url);
const output = fileURLToPath(
  new URL(
    "../../frontend/public/department-setup-checklist.pdf",
    import.meta.url,
  ),
);

const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH }
    : {},
);
try {
  const page = await browser.newPage();
  await page.goto(source.href);
  await page.pdf({
    path: output,
    preferCSSPageSize: true,
    printBackground: true,
    tagged: true,
    displayHeaderFooter: true,
    headerTemplate: "<span></span>",
    footerTemplate:
      '<div style="width:100%;padding:0 0.6in;font:8pt sans-serif;display:flex;justify-content:space-between">' +
      "<span>The Logbook: Department Setup Checklist</span>" +
      '<span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>',
  });
} finally {
  await browser.close();
}
