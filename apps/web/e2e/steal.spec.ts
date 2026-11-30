import { expect, test, type Page } from "@playwright/test";
import { fakeChain, LATEST } from "./fake-chain";

const RPC = "https://evm-testnet.qore.host/**";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST" };

/** Serves the testnet's answers from `fake-chain.ts`. Counts every method so the test can see nothing is sent. */
async function mockRpc(page: Page, methods: string[]) {
  await page.route(RPC, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    const body = request.postDataJSON() as { id: number; method: string; params: unknown[] };
    methods.push(body.method);
    const reply = fakeChain(body.method, body.params);
    await route.fulfill({ status: 200, headers: { ...CORS, "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: body.id, ...reply }) });
  });
}

for (const width of [390, 1440]) {
  test(`try to steal it runs every attempt against a mocked testnet at ${width}px`, async ({ page }) => {
    const methods: string[] = [];
    await mockRpc(page, methods);
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/verify#steal");
    await expect(page.getByRole("heading", { level: 2, name: /Try to steal it/ })).toBeVisible();

    await page.getByRole("button", { name: "Run every attempt" }).click();
    const panel = page.locator("#steal");
    // Each attempt is one line until opened; open them all to read the decoded reverts.
    await panel.getByRole("button", { name: "Show all details" }).click();
    await expect(panel.getByText("Refused by the contract")).toHaveCount(5, { timeout: 20_000 });
    await expect(panel.getByText("Unexpected answer")).toHaveCount(0);
    await expect(panel.getByText("SignatureInvalid()").first()).toBeVisible();
    await expect(panel.getByText("0x37e8456b").first()).toBeVisible();
    await expect(panel.getByText(/Expired\(deadline=\d+\)/)).toBeVisible();
    await expect(panel.getByText("Control: succeeded").first()).toBeVisible();
    await expect(panel.getByText("None takes an address.").first()).toBeVisible();
    await expect(panel.getByText(LATEST.toString(), { exact: false }).first()).toBeVisible();

    await page.getByRole("button", { name: "Read live ledger state" }).click();
    await expect(panel.getByText(`The ledgers these simulations hit, at block ${LATEST.toString()}.`)).toBeVisible();

    // Reads only. Nothing like eth_sendRawTransaction or eth_sendTransaction ever leaves the page.
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.filter((method) => method.startsWith("eth_send"))).toHaveLength(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("try to steal it says the testnet could not be reached when the RPC fails", async ({ page }) => {
  await page.route(RPC, (route) => route.abort("failed"));
  await page.goto("/verify#steal");
  const forge = page.locator('[data-attack="forge"]');
  await forge.locator("summary").click();
  await page.getByRole("button", { name: "Try it: forge a signature" }).click();
  await expect(forge.getByText("Could not reach the testnet").first()).toBeVisible();
  await expect(page.locator("#steal").getByText("Refused by the contract")).toHaveCount(0);
});
