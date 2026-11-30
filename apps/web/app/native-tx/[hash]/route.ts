import { nativeHashes } from "@/lib/native-calls";

const REST = "https://api-testnet.qore.host";

/** One recorded Native transaction from lib/fixtures/native-calls.json. No other hash and no other REST path is proxied. */
export async function GET(_request: Request, context: { params: Promise<{ hash: string }> }) {
  const { hash } = await context.params;
  if (!nativeHashes().includes(hash)) {
    return Response.json({ error: "This page will not query that transaction." }, { status: 400 });
  }
  try {
    const response = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${hash}`, { headers: { "user-agent": "haven-ledger" }, cache: "no-store" });
    if (!response.ok) return Response.json({ error: "Could not reach the testnet" }, { status: 502 });
    const body: unknown = await response.json();
    return Response.json(body, { headers: { "cache-control": "public, max-age=300" } });
  } catch {
    return Response.json({ error: "Could not reach the testnet" }, { status: 502 });
  }
}
