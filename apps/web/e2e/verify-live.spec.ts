import { expect, test } from "@playwright/test";

test("verify both lanes against the live testnet", async ({ page }) => {
  test.skip(process.env.HAVEN_LIVE_VERIFY !== "1", "Set HAVEN_LIVE_VERIFY=1 to read the testnet.");
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/verify");
  await page.getByRole("button", { name: "Verify both lanes" }).click();
  await expect(page.getByText(/Checking \d+ of/).first()).toBeVisible();
  await page.locator("#fusd").getByRole("button", { name: "Show all details" }).click();
  await expect(page.getByText("Both lanes agree. The Native receipt names this payout.").first()).toBeVisible({ timeout: 170_000 });
  await expect(page.getByText("Could not reach the testnet")).toHaveCount(0);
  await expect(page.getByText("Refused before broadcast; there is no hash.").first()).toBeVisible();
  let overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.setViewportSize({ width: 1440, height: 900 });
  overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("try to steal it against the live testnet", async ({ page }) => {
  test.skip(process.env.HAVEN_LIVE_VERIFY !== "1", "Set HAVEN_LIVE_VERIFY=1 to read the testnet.");
  test.setTimeout(180_000);
  await page.goto("/verify#steal");
  await page.getByRole("button", { name: "Run every attempt" }).click();
  const panel = page.locator("#steal");
  await panel.getByRole("button", { name: "Show all details" }).click();
  // Every attack reverts with the contract's own error, and every control call succeeds. Nothing else is accepted.
  await expect(panel.getByText("Refused by the contract")).toHaveCount(5, { timeout: 170_000 });
  await expect(panel.getByText("Unexpected answer")).toHaveCount(0);
  await expect(panel.getByText("Could not reach the testnet")).toHaveCount(0);
  await expect(panel.getByText("Control: succeeded")).toHaveCount(4);
  await expect(panel.getByText("SignatureInvalid()")).toHaveCount(9);
  await expect(panel.getByText(/^Expired\(deadline=1795340136\)$/)).toBeVisible();
});

test("Verify everything against the live testnet", async ({ page }) => {
  test.skip(process.env.HAVEN_LIVE_VERIFY !== "1", "Set HAVEN_LIVE_VERIFY=1 to read the testnet.");
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/verify");
  await page.getByRole("button", { name: "Verify everything" }).click();
  // Every section runs its own checks; the line is a pass only when all of them matched and none was unreachable.
  await expect(page.getByTestId("overall")).toHaveText("All 23 checks matched what was recorded or were refused as expected.", { timeout: 230_000 });
  await expect(page.locator('[data-card="fusd"]')).toContainText("7 checked · 2 agreed · 4 refused · 1 no hash");
  await expect(page.locator('[data-card="steal"]')).toContainText("5 refused by the contract");
  await expect(page.getByText("Could not reach the testnet")).toHaveCount(0);
});
