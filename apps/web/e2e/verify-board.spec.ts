import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

/**
 * The /verify overview: five cards, one "Verify everything" button, one tab per section.
 *
 * The chain here is a replay. `fixtures/verify-replies.json` holds the answers the live testnet and this site's Native
 * proxies gave to every read "Verify everything" made on 30 November 2026, keyed by request. A read that is not in the
 * file is aborted, so a check that asks for something new shows "Could not reach the testnet", never a pass.
 * Re-record with: HAVEN_RECORD_REPLIES=1 npx playwright test e2e/verify-board.spec.ts -g record
 */

const RPC = "https://evm-testnet.qore.host/**";
const PROXIES = ["**/native-receipt/**", "**/native-bank/**", "**/native-tx/**"];
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST" };
/** Playwright runs from apps/web. `import.meta` is avoided: Playwright loads this file as CommonJS. */
const REPLIES = join(process.cwd(), "e2e", "fixtures", "verify-replies.json");
const SECTIONS = ["fusd", "qor", "native", "steal", "spoof"] as const;
const TAB: Record<(typeof SECTIONS)[number], string> = {
  fusd: "fUSD ledger",
  qor: "QOR ledger",
  native: "Native calls",
  steal: "Try to steal it",
  spoof: "Spoofed receipt",
};
const HEADING: Record<(typeof SECTIONS)[number], RegExp> = {
  fusd: /The fUSD ledger/,
  qor: /Native QOR/,
  native: /Native to EVM to Native/,
  steal: /Try to steal it/,
  spoof: /Spoofed receipt example/,
};

/** Answers in the order they came. "latest" moves while the attacks run, so each repeat of a read gets the next one. */
type Replies = { rpc: Record<string, unknown[]>; proxy: Record<string, { status: number; body: string }> };

function rpcKey(body: { method: string; params: unknown[] }) {
  return `${body.method} ${JSON.stringify(body.params)}`;
}

/**
 * The forge attack signs with fresh random bytes, so its calldata never repeats. For an eth_call that is not in the
 * file, the replay accepts a recorded call with the same target, sender, block, length and first 200 bytes (selector,
 * amount, offsets, deadline and memo): the same call with a different random signature.
 */
function looseKey(key: string): string | null {
  if (!key.startsWith("eth_call ")) return null;
  const [call, block] = JSON.parse(key.slice("eth_call ".length)) as [{ from?: string; to?: string; data?: string }, unknown];
  const data = call.data ?? "";
  return JSON.stringify([call.from, call.to, block, data.length, data.slice(0, 402)]);
}

async function replay(page: Page, methods: string[]) {
  const replies = JSON.parse(readFileSync(REPLIES, "utf8")) as Replies;
  const seen = new Map<string, number>();
  const loose = new Map<string, string>();
  for (const key of Object.keys(replies.rpc)) {
    const near = looseKey(key);
    if (near) loose.set(near, key);
  }
  await page.route(RPC, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = request.postDataJSON() as { id: number; method: string; params: unknown[] };
    methods.push(body.method);
    const exact = rpcKey(body);
    const near = looseKey(exact);
    const key = replies.rpc[exact] ? exact : ((near && loose.get(near)) ?? exact);
    const answers = replies.rpc[key] ?? [];
    const index = seen.get(key) ?? 0;
    seen.set(key, index + 1);
    const reply = answers[Math.min(index, answers.length - 1)];
    if (!reply) return route.abort("failed");
    await route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ ...(reply as object), id: body.id }) });
  });
  for (const pattern of PROXIES) {
    await page.route(pattern, async (route) => {
      const found = replies.proxy[new URL(route.request().url()).pathname];
      if (!found) return route.abort("failed");
      await route.fulfill({ status: found.status, headers: { "content-type": "application/json" }, body: found.body });
    });
  }
}

async function overflowOf(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

function card(page: Page, key: string) {
  return page.locator(`[data-card="${key}"]`);
}

test("record the testnet's answers for the replay", async ({ page }) => {
  test.skip(process.env.HAVEN_RECORD_REPLIES !== "1", "Set HAVEN_RECORD_REPLIES=1 to re-record from the live testnet.");
  test.setTimeout(300_000);
  const replies: Replies = { rpc: {}, proxy: {} };
  await page.route(RPC, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = request.postDataJSON() as { method: string; params: unknown[] };
    expect(body.method.startsWith("eth_send")).toBe(false);
    const response = await route.fetch();
    const text = await response.text();
    const { id: _id, ...reply } = JSON.parse(text) as Record<string, unknown>;
    (replies.rpc[rpcKey(body)] ??= []).push(reply);
    await route.fulfill({ response, body: text });
  });
  for (const pattern of PROXIES) {
    await page.route(pattern, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      replies.proxy[new URL(route.request().url()).pathname] = { status: response.status(), body };
      await route.fulfill({ response, body });
    });
  }
  await page.goto("/verify");
  await page.getByRole("button", { name: "Verify everything" }).click();
  await expect(page.getByTestId("overall")).toHaveText(/^All \d+ checks matched/, { timeout: 280_000 });
  writeFileSync(REPLIES, `${JSON.stringify(replies)}\n`);
});

test("the overview, the button and the tab bar fit in the first screen at 1440x900", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/verify");
  await expect(page.getByRole("heading", { level: 1, name: /both lanes/i })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Verify everything" })).toBeInViewport();
  for (const key of SECTIONS) {
    await expect(card(page, key)).toBeInViewport({ ratio: 1 });
    await expect(card(page, key).getByRole("button", { name: `Open ${TAB[key]}` })).toBeInViewport();
  }
  await expect(page.getByRole("tablist", { name: "Sections" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("tab", { name: /fUSD ledger/ })).toHaveAttribute("aria-selected", "true");
  await expect(card(page, "fusd")).toContainText("Not checked yet");
  await expect(card(page, "spoof")).toContainText("Rejected: its sender is not the ledger");
  await expect(page.getByTestId("overall")).toContainText("Not read yet");
});

test.describe("against a replayed testnet", () => {
  test.skip(!existsSync(REPLIES), "No recorded replies.");

  test("Verify everything fills every card and says all checks matched", async ({ page }) => {
    test.setTimeout(120_000);
    const methods: string[] = [];
    await replay(page, methods);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/verify");
    await page.getByRole("button", { name: "Verify everything" }).click();
    await expect(page.getByTestId("overall")).toHaveText("All 23 checks matched what was recorded or were refused as expected.", { timeout: 100_000 });
    await expect(card(page, "fusd")).toContainText("7 checked · 2 agreed · 4 refused · 1 no hash");
    await expect(card(page, "qor")).toContainText("6 checked · 2 agreed · 4 refused");
    await expect(card(page, "native")).toContainText("4 checked · 2 landed · 2 rolled back whole");
    await expect(card(page, "steal")).toContainText("5 refused by the contract");
    await expect(card(page, "spoof")).toContainText("Rejected: its sender is not the ledger");
    await expect(page.getByText("Could not reach the testnet")).toHaveCount(0);
    // The sections show the same verdicts: the button ran their own checks.
    await expect(page.locator("#fusd").getByText("Both lanes agree", { exact: true })).toHaveCount(2);
    await expect(page.locator("#steal").getByText("Refused by the contract")).toHaveCount(5);
    await expect(page.locator("#native").getByText("Landed, one transaction")).toHaveCount(2);
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.filter((method) => method.startsWith("eth_send"))).toHaveLength(0);
  });

  test("an unreachable testnet fills the cards with no pass", async ({ page }) => {
    test.setTimeout(90_000);
    await page.route(RPC, (route) => route.abort("failed"));
    for (const pattern of PROXIES) await page.route(pattern, (route) => route.abort("failed"));
    await page.goto("/verify");
    await page.getByRole("button", { name: "Verify everything" }).click();
    await expect(page.getByTestId("overall")).toHaveText(/^Could not reach the testnet for \d+ of 23 checks\. That is not a pass\.$/, { timeout: 80_000 });
    for (const key of ["fusd", "qor", "native", "steal"]) await expect(card(page, key)).toContainText("Could not reach the testnet");
    await expect(page.getByText(/All \d+ checks matched/)).toHaveCount(0);
    await expect(page.getByText("Both lanes agree", { exact: true })).toHaveCount(0);
    await expect(page.locator("#steal").getByText("Refused by the contract")).toHaveCount(0);
    await expect(page.getByText("Landed, one transaction")).toHaveCount(0);
  });
});

for (const key of SECTIONS) {
  test(`/verify#${key} opens its tab`, async ({ page }) => {
    await page.goto(`/verify#${key}`);
    await expect(page.getByRole("tab", { name: new RegExp(TAB[key]) })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("heading", { level: 2, name: HEADING[key] })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: HEADING[key] })).toBeInViewport();
    for (const other of SECTIONS.filter((item) => item !== key)) await expect(page.locator(`#panel-${other}`)).toBeHidden();
  });
}

test("tabs, cards and the intro link switch sections and keep the hash", async ({ page }) => {
  await page.goto("/verify");
  await expect(page.locator("#panel-fusd")).toBeVisible();
  await page.getByRole("tab", { name: /Native calls/ }).click();
  await expect(page.locator("#panel-native")).toBeVisible();
  await expect(page.locator("#panel-fusd")).toBeHidden();
  await expect(page).toHaveURL(/#native$/);
  await page.getByRole("button", { name: "Open QOR ledger" }).click();
  await expect(page.getByRole("tab", { name: /QOR ledger/ })).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/#qor$/);
  await page.getByRole("tab", { name: /QOR ledger/ }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: /Native calls/ })).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole("link", { name: "try to steal it" }).click();
  await expect(page.getByRole("tab", { name: /Try to steal it/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { level: 2, name: /Try to steal it/ })).toBeInViewport();
});

test("a row opens to its full detail and closes again", async ({ page }) => {
  await page.goto("/verify#fusd");
  const row = page.locator('[data-scene="fusd-1"]');
  const hash = "0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3";
  await expect(row.getByText("0x915c5f80…e468a3")).toBeVisible();
  await expect(row.getByText(hash)).toBeHidden();
  await row.locator("summary").click();
  await expect(row.getByText(hash)).toBeVisible();
  await row.locator("summary").click();
  await expect(row.getByText(hash)).toBeHidden();

  const panel = page.locator("#fusd");
  await panel.getByRole("button", { name: "Show all details" }).click();
  await expect(panel.locator("details[open]")).toHaveCount(7);
  await expect(panel.getByText("Refused before broadcast; there is no hash.")).toBeVisible();
  await panel.getByRole("button", { name: "Hide all details" }).click();
  await expect(panel.locator("details[open]")).toHaveCount(0);

  await page.getByRole("tab", { name: /Try to steal it/ }).click();
  const forge = page.locator('[data-attack="forge"]');
  await forge.locator("summary").click();
  await expect(forge.getByRole("button", { name: "Try it: forge a signature" })).toBeVisible();
});

for (const width of [390, 768, 1440]) {
  test(`no tab scrolls sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/verify");
    expect(await overflowOf(page)).toBeLessThanOrEqual(1);
    for (const key of SECTIONS) {
      await page.getByRole("tab", { name: new RegExp(TAB[key]) }).click();
      await expect(page.locator(`#panel-${key}`)).toBeVisible();
      const panel = page.locator(`#panel-${key}`);
      const toggle = panel.getByRole("button", { name: "Show all details" });
      if (await toggle.count()) await toggle.click();
      expect(await overflowOf(page)).toBeLessThanOrEqual(1);
    }
  });
}
