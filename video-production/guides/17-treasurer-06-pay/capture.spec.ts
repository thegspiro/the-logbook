import { expect, test } from "@playwright/test";

import type {
  CheckRequest,
  PurchaseRequest,
} from "../../../frontend/src/modules/finance/types";
import { SCALE, centre, recordShots, tap } from "../../lib/recorder";
import {
  VIEW,
  check,
  oakville,
  open,
  openFinance,
  pdf,
  purchase,
  ring,
  step,
  type,
  usd,
  LINE_GEAR,
} from "../../lib/treasurer";
import { PAYMENTS, reports } from "../../lib/treasurer-reports";

/**
 * Treasurer guide, Episode 6 — "Pay for a Purchase or a Check", on a landscape tablet.
 *
 * One purchase from Approved to Paid, then one check from Approved to Issued
 * to Voided. Neither is paid without its receipt (`FinanceService.mark_pr_paid`
 * and `issue_check` both refuse), and voiding keeps the check on the payments
 * register beside a second row that takes it back. The vendors, amounts and
 * check numbers are invented.
 */

const PR = "d7fa1b2c-6e8f-4a90-9b3c-4d5e6f708192";
const CR = "e8ab2c3d-7f90-4ba1-8c4d-5e6f708192a3";
const NOZZLES = "Hose nozzles, Engine 2";
const ELECTRIC = "Oakville Electric";
const NOW = "2026-10-14T15:00:00Z";

const dept = oakville();
const nozzles: PurchaseRequest = purchase(
  PR,
  "PR-2026-0051",
  NOZZLES,
  "Valley Fire Equipment",
  1200,
  {
    budgetId: LINE_GEAR,
    description: "Two of the old nozzles leak at the bale.",
    approvedAt: "2026-10-06T15:00:00Z",
    approvalSteps: [
      step("purchase_request", PR, 1, "Treasurer review", "Treasurer", {
        actedAt: "2026-10-05T15:00:00Z",
      }),
      step("purchase_request", PR, 2, "Chief approval", "Fire Chief", {
        actedAt: "2026-10-06T15:00:00Z",
      }),
    ],
  },
);
const electric: CheckRequest = check(
  CR,
  "CR-2026-0071",
  ELECTRIC,
  "October electric service, Station 1",
  1087.36,
  {
    approvedAt: "2026-10-13T15:00:00Z",
    canIssue: true,
    receiptDocumentId: "doc-electric",
    receiptFileUrl: `/api/v1/finance/check-requests/${CR}/receipt`,
    approvalSteps: [
      step("check_request", CR, 1, "President approval", "President", {
        actedAt: "2026-10-13T15:00:00Z",
      }),
    ],
  },
);
dept.purchases = [nozzles];
dept.checks = [electric];
const payments = [...PAYMENTS];

test.use({ ...VIEW, deviceScaleFactor: SCALE });

test("capture 17-treasurer-06-pay", async ({ page }) => {
  test.setTimeout(600_000);
  await openFinance(page, dept, NOW, {
    ...reports(dept, "2026-10-14", payments),
    "POST purchase-requests/:id/mark-ordered": () =>
      Object.assign(nozzles, { status: "ordered", orderedAt: NOW }),
    "POST purchase-requests/:id/mark-received": () =>
      Object.assign(nozzles, { status: "received", receivedAt: NOW }),
    "POST purchase-requests/:id/receipt": () =>
      Object.assign(nozzles, {
        receiptDocumentId: "doc-invoice",
        receiptFileUrl: `/api/v1/finance/purchase-requests/${PR}/receipt`,
      }),
    "POST purchase-requests/:id/mark-paid": ({ query }) => {
      const paid = Number(query.get("actual_amount"));
      return Object.assign(nozzles, {
        status: "paid",
        paidAt: NOW,
        actualAmount: usd(paid),
        paidDifference: usd(paid - Number(nozzles.estimatedAmount)),
      });
    },
    "POST check-requests/:id/issue": ({ query }) => {
      const checkNumber = query.get("check_number") ?? "";
      const row = {
        paidOn: "2026-10-14",
        entityId: CR,
        number: electric.requestNumber,
        payee: ELECTRIC,
        description: "October service",
        budgetLine: "Utilities",
        checkNumber,
      };
      if (!electric.amount)
        throw new Error("the check request has no amount to pay");
      payments.push({ ...row, kind: "check_request", amount: electric.amount });
      return Object.assign(electric, {
        status: "issued",
        canIssue: false,
        checkNumber,
        checkDate: NOW,
      });
    },
    "POST check-requests/:id/void": () => {
      const issued = payments.at(-1);
      if (issued)
        payments.push({
          ...issued,
          kind: "check_void",
          amount: `-${electric.amount}`,
        });
      return Object.assign(electric, { status: "voided", voidedAt: NOW });
    },
  });
  const main = page.getByRole("main");
  const dialog = page.getByRole("dialog");
  const button = (name: string) =>
    main.getByRole("button", { name, exact: true });
  await open(
    page,
    `/finance/purchase-requests/${PR}`,
    main.getByRole("heading", { name: NOZZLES }),
  );

  await recordShots(page, "17-treasurer-06-pay", async (shot) => {
    await shot("hook", async () => {
      await page.waitForTimeout(1200);
      await ring(
        page,
        main.getByText("Approved", { exact: true }).first(),
        2200,
      );
    });

    await shot("ordered", async () => {
      await tap(page, button("Mark Ordered"));
      await expect(button("Mark Received")).toBeVisible();
    });

    await shot("received", async () => {
      await tap(page, button("Mark Received"));
      await expect(button("Mark Paid")).toBeDisabled();
    });

    await shot("paper", async () => {
      await ring(page, main.locator("#pr-receipt-needed"), 2400);
      const attach = main.locator("label", { hasText: "Attach receipt" });
      await ring(page, attach, 900);
      await main
        .locator('input[type="file"]')
        .setInputFiles(pdf("valley-fire-invoice.pdf"));
      await expect(button("Mark Paid")).toBeEnabled();
    });

    await shot("amount", async () => {
      await tap(page, button("Mark Paid"));
      const amount = dialog.locator("#mark-paid-amount");
      await ring(page, amount, 3000);
      await type(page, amount, "1264.50", 220);
    });

    await shot(
      "difference",
      async () => {
        await tap(page, dialog.getByRole("button", { name: "Mark paid" }));
        const difference = main.getByText("Difference from Approved");
        await ring(page, difference.locator(".."), 2600);
      },
      async () => {
        await open(
          page,
          "/finance/check-requests",
          main.getByText(ELECTRIC).first(),
        );
      },
    );

    await shot("check", async () => {
      await page.waitForTimeout(1500);
      await tap(page, main.getByText(ELECTRIC).first());
      await expect(button("Issue Check")).toBeVisible();
    });

    await shot("issue", async () => {
      await ring(
        page,
        main.getByRole("button", { name: `Download receipt for ${ELECTRIC}` }),
        1500,
      );
      await tap(page, button("Issue Check"));
      await type(page, dialog.getByLabel("Check number"), "2214", 260);
    });

    await shot("number", async () => {
      await ring(page, dialog.getByLabel("Check number"), 3200);
      await tap(page, dialog.getByRole("button", { name: "Issue check" }));
      await expect(button("Void Request")).toBeVisible();
    });

    await shot(
      "void",
      async () => {
        await tap(page, button("Void Request"));
        await expect(
          dialog.getByRole("heading", { name: "Void this check?" }),
        ).toBeVisible();
        await page.waitForTimeout(1600);
        await tap(page, dialog.getByRole("button", { name: "Void check" }));
        await expect(main.getByText("Voided").first()).toBeVisible();
      },
      async () => {
        await open(
          page,
          "/finance/reports?report=payments-register",
          main.getByText("Payments register").last(),
        );
        await main.locator("#register-start").fill("2026-10-01");
        await main.locator("#register-end").fill("2026-10-31");
        await expect(main.getByText("Check voided")).toBeVisible();
      },
    );

    await shot("register", async () => {
      const rows = main.getByRole("row").filter({ hasText: "October service" });
      await centre(page, rows.last());
      await ring(page, rows.first(), 2600);
      await ring(page, rows.last(), 2600);
    });
  });
});
