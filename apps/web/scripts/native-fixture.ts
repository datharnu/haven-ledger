/**
 * Writes lib/fixtures/native-calls.json from deployments/native/native-<n>.json. Reads local files
 * only: no network, no key. Hashes and the recorded outcome only; signatures are not copied.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../../../deployments/native/", import.meta.url);
const deploy = new URL("../../../deployments/ledger-qor.json", import.meta.url);
const out = new URL("../lib/fixtures/native-calls.json", import.meta.url);

type Record = {
  ok?: boolean;
  scene: number;
  title: string;
  ranAt?: string;
  outcome: "landed" | "rolled-back";
  send?: { uqor: string };
  expectedReason?: string;
  tx?: { hash: string; height?: string; code?: number; codespace?: string };
  receipt?: { id: string };
  bank?: { payee: { delta: string }; ledger: { delta: string } };
};

function main(): void {
  const doc = JSON.parse(readFileSync(deploy, "utf8")) as {
    ok?: boolean;
    ledger?: string;
    ledgerAccount?: string;
    constructorArgs?: { payer: string; payee: string; receipts: string };
    accounts?: { payer: string; payee: string };
  };
  if (!doc.ok || !doc.ledger || !doc.ledgerAccount || !doc.constructorArgs || !doc.accounts) throw new Error("deployments/ledger-qor.json is not ok");
  const calls = [];
  let recordedOn: string | null = null;
  const files = existsSync(dir) ? readdirSync(dir).filter((file) => /^native-[0-9]+\.json$/.test(file)) : [];
  const records = files.map((file) => JSON.parse(readFileSync(new URL(file, dir), "utf8")) as Record).filter((record) => record.ok);
  for (const record of records.sort((a, b) => a.scene - b.scene)) {
    if (!record.tx?.hash || !/^[0-9A-F]{64}$/.test(record.tx.hash)) throw new Error(`native ${record.scene} has no Native hash`);
    const bank = record.bank ? `Bank at ${record.tx.height}: payee ${record.bank.payee.delta}, ledger ${record.bank.ledger.delta} uqor.` : "";
    const summary =
      record.outcome === "landed"
        ? `Code 0 in block ${record.tx.height}. Receipt ${record.receipt?.id ?? "?"} from the ledger. ${bank}`
        : `Code ${record.tx.code} (${record.tx.codespace}) in block ${record.tx.height}: ${record.expectedReason ?? "refused"}. ${bank}`;
    calls.push({
      scene: record.scene,
      title: record.title,
      hash: record.tx.hash,
      outcome: record.outcome,
      ...(record.send ? { send: record.send } : {}),
      record: summary.trim(),
    });
    if (record.ranAt) recordedOn = new Date(record.ranAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  }
  const fixture = {
    recordedOn,
    network: "qorechain-diana",
    chainId: 9800,
    ledger: doc.ledger,
    ledgerAccount: doc.ledgerAccount,
    payer: { qor: doc.accounts.payer, evm: doc.constructorArgs.payer },
    payee: { qor: doc.accounts.payee, evm: doc.constructorArgs.payee },
    receipts: doc.constructorArgs.receipts,
    calls,
  };
  writeFileSync(out, `${JSON.stringify(fixture, null, 2)}\n`);
  console.log(`wrote ${calls.length} native calls`);
}

main();
