/**
 * The payer's recorded Native `MsgCrossVMCall`s into the QOR ledger. `fixtures/native-calls.json`
 * has no calls until `npm run fixture:native` copies hashes from `deployments/native/`. The fixture
 * names the transactions to read and what each must show; the verdict still comes from the chain.
 */
import fixture from "./fixtures/native-calls.json";

export type NativeCallEntry = {
  scene: number;
  title: string;
  /** The Native transaction hash, 64 upper-case hex characters. */
  hash: string;
  outcome: "landed" | "rolled-back";
  send?: { uqor: string };
  /** What `deployments/native/native-<n>.json` recorded, shown before the check runs. */
  record: string;
};

export type NativeFixture = {
  recordedOn: string | null;
  network: string;
  chainId: number;
  ledger: string;
  ledgerAccount: string;
  payer: { qor: string; evm: string };
  payee: { qor: string; evm: string };
  receipts: string;
  calls: NativeCallEntry[];
};

export const nativeCalls = fixture as NativeFixture;

export function hasNativeCalls(source: NativeFixture = nativeCalls): boolean {
  return source.calls.length > 0;
}

/** The only Native transactions the page's proxy will fetch. */
export function nativeHashes(source: NativeFixture = nativeCalls): string[] {
  return source.calls.map((call) => call.hash).filter((hash) => /^[0-9A-F]{64}$/.test(hash));
}

/** The bank accounts a native call moves: the ledger, its payee and its payer. Empty until a call is recorded. */
export function nativeBankAccounts(source: NativeFixture = nativeCalls): string[] {
  if (!hasNativeCalls(source)) return [];
  return [source.ledgerAccount, source.payee.qor, source.payer.qor];
}
