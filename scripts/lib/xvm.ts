/**
 * The Native → EVM path into the QOR ledger: the payer's own account sends a hybrid-signed
 * `MsgCrossVMCall` that runs `HavenLedgerQor.pay` (or `refund`), optionally after a bank `MsgSend`
 * in the same transaction. Shared by `scripts/native-calls.ts`, `evidence.ts` and `reconcile.ts`.
 *
 * Reading a record (`verifyNativeRecord`) needs no key. Signing and sending are only in
 * `simulateNative` and `sendNative`, which the scenes script reaches only with a flag.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { EncodeObject } from "@cosmjs/proto-signing";
import { StargateClient } from "@cosmjs/stargate";
import { mldsa87 } from "@qorechain/pqc";
import { EthNativeSigner, type UnifiedAccount } from "@qorechain/sdk";
import { TESTNET } from "haven-pq-kit/network";
import { decodeFunctionData, getAddress, hexToBytes, type Abi, type Address, type Hex } from "viem";
import { NATIVE_QOR, PAY_QOR, REFUND_QOR, commitmentOf, payoutMessage, qorNoteOf } from "../../src/ts/ledger.js";
import { CROSSVM_CALL, checkNativeCall, readNativeCall, type NativeCallCheck, type NativeCallFacts } from "../../src/ts/native-call.js";
import { CHAIN_ID, accountSequence, evmClient } from "./chain.js";
import { UQOR_WEI, bankDelta, nativeReceipt, type BankDelta } from "./native.js";
import type { QorLedger } from "./qor.js";

export const NATIVE_DIR = "deployments/native";
const HEADERS = { "user-agent": "haven-ledger" };

/** 0.15 uqor per gas, the rate every recorded Haven Native transaction paid (the network minimum is 0.1). */
export const GAS_PRICE_MILLI = 150n;
/** The limit a call that must fail is sent with. Simulated refusals stop near 1,050,000 gas. */
export const FAIL_GAS = 2_600_000n;
/** No native call here may ask for more: at 0.15 uqor per gas that is 450,000 uqor. */
export const MAX_GAS = 3_000_000n;

export function feeFor(gas: bigint): bigint {
  return (gas * GAS_PRICE_MILLI + 999n) / 1000n;
}

export function nativePath(scene: number): string {
  return `${NATIVE_DIR}/native-${scene}.json`;
}

export type NativeCallRecord = {
  network: string;
  scene: number;
  ok: boolean;
  ranAt?: string;
  /** What the transaction must show: every message kept, or all of them undone. */
  outcome: "landed" | "rolled-back";
  title: string;
  ledger: Address;
  ledgerAccount: string;
  payer: { qor: string; evm: Address };
  payee: { qor: string; evm: Address };
  receipts: string;
  /** The bank send from the payer to the ledger's qor1 in the same transaction, if any. */
  send?: { uqor: string };
  /** The ledger call the payer signed with ML-DSA-87. Its signature is in the transaction too. */
  call?: { fn: "pay" | "refund"; amount: string; memo: string; deadline: string; nonce: string; signature: Hex };
  /** The reason `eth_call` from the payer gave before sending, for a call that must fail. */
  expectedReason?: string;
  preflight?: { simulatedGas?: string; simulateError?: string; gas: string; fee: string };
  tx?: { hash: string; height?: string; code?: number; codespace?: string; gasUsed?: string; gasWanted?: string; fee?: string; rawLog?: string };
  before?: { nonce: string; payoutCount: string; receiptCount: number; ledgerUqor: string; payeeUqor: string; payerUqor: string };
  after?: { nonce: string; payoutCount: string; receiptCount: number; ledgerUqor: string; payeeUqor: string; payerUqor: string };
  receipt?: { id: string; sender: string; note: string; height: string };
  payout?: { id: string; to: string; amount: string; receiptId: string; nativeHeight: string; evmBlock: string; commitment: string };
  bank?: { payee: BankDelta; ledger: BankDelta; payer: BankDelta };
};

/** Every recorded native call, finished ones only, in scene order. */
export function nativeRecords(): NativeCallRecord[] {
  if (!existsSync(NATIVE_DIR)) return [];
  return readdirSync(NATIVE_DIR)
    .filter((file) => /^native-[0-9]+\.json$/.test(file))
    .map((file) => JSON.parse(readFileSync(`${NATIVE_DIR}/${file}`, "utf8")) as NativeCallRecord)
    .filter((record) => record.ok)
    .sort((a, b) => a.scene - b.scene);
}

export function crossVmCallMsg(sender: string, ledger: Address, data: Hex): EncodeObject {
  // source_vm is ignored by the chain (it derives the caller's lane), but ValidateBasic needs a VM
  // name that differs from the target. "cosmwasm" is the chain's own placeholder for an EVM target.
  return {
    typeUrl: CROSSVM_CALL,
    value: { sender, sourceVm: "cosmwasm", targetVm: "evm", targetContract: ledger, payload: hexToBytes(data), funds: [], async: false },
  };
}

export function bankSendMsg(from: string, to: string, uqor: bigint): EncodeObject {
  return { typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: from, toAddress: to, amount: [{ denom: "uqor", amount: uqor.toString() }] } };
}

async function signed(account: UnifiedAccount, messages: EncodeObject[], gas: bigint): Promise<Uint8Array> {
  const signer = new EthNativeSigner(account, { signMode: "hybrid", rest: TESTNET.rest, signBytesVersion: "auto" });
  const signBytesVersion = await signer.resolveSignBytesVersion(CHAIN_ID);
  const auth = await accountSequence(account);
  const fee = { amount: [{ denom: "uqor", amount: feeFor(gas).toString() }], gas: gas.toString() };
  return signer.sign({ chainId: CHAIN_ID, messages, fee, accountNumber: auth.accountNumber, sequence: auth.sequence, signBytesVersion }).txRawBytes;
}

/** `/cosmos/tx/v1beta1/simulate`. Signs in memory; nothing is broadcast and no state is kept. */
export async function simulateNative(account: UnifiedAccount, messages: EncodeObject[]): Promise<{ ok: true; gasUsed: bigint } | { ok: false; error: string }> {
  const tx = await signed(account, messages, MAX_GAS);
  const response = await fetch(`${TESTNET.rest}/cosmos/tx/v1beta1/simulate`, {
    method: "POST",
    headers: { ...HEADERS, "content-type": "application/json" },
    body: JSON.stringify({ tx_bytes: Buffer.from(tx).toString("base64") }),
  });
  const body = (await response.json()) as { gas_info?: { gas_used?: string }; message?: string };
  if (response.ok && body.gas_info?.gas_used) return { ok: true, gasUsed: BigInt(body.gas_info.gas_used) };
  return { ok: false, error: (body.message ?? `simulate returned ${response.status}`).split(" [")[0] ?? "" };
}

/**
 * Broadcasts one hybrid-signed transaction and waits for its block. Returns the block's verdict, a
 * non-zero code included: a call that must fail is sent on purpose. A refusal before any block
 * (CheckTx) throws, because then there is nothing on chain to record.
 */
export async function sendNative(account: UnifiedAccount, messages: EncodeObject[], gas: bigint): Promise<{ hash: string; code: number; height?: number }> {
  if (gas > MAX_GAS) throw new Error(`gas ${gas} is above ${MAX_GAS}`);
  const tx = await signed(account, messages, gas);
  const node = await StargateClient.connect(TESTNET.rpc);
  try {
    const result = await node.broadcastTx(tx);
    return { hash: result.transactionHash, code: result.code, height: result.height };
  } finally {
    node.disconnect();
  }
}

/** The REST answer for a Native transaction, retried while the node indexes it. */
export async function fetchNativeTx(hash: string, attempts = 10): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(`${TESTNET.rest}/cosmos/tx/v1beta1/txs/${hash}`, { headers: HEADERS });
    if (response.ok) return response.json();
    if (attempt + 1 >= attempts) throw new Error(`tx ${hash} returned ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
}

const QOR_ABI = (JSON.parse(readFileSync("out/HavenLedgerQor.sol/HavenLedgerQor.json", "utf8")) as { abi: Abi }).abi;

function field(value: unknown, name: string, index: number): string {
  if (value && typeof value === "object" && name in value) {
    const named = (value as Record<string, unknown>)[name];
    if (named !== undefined) return String(named);
  }
  if (Array.isArray(value) && value[index] !== undefined) return String(value[index]);
  throw new Error(`missing ${name}`);
}

/** What a native call's calldata says, decoded against the QOR ledger ABI. */
export function decodeLedgerCall(calldata: Hex): { fn: "pay" | "refund"; amount: bigint; memo: string; deadline: bigint; signature: Hex } {
  const decoded = decodeFunctionData({ abi: QOR_ABI, data: calldata });
  if (decoded.functionName !== "pay" && decoded.functionName !== "refund") throw new Error(`the call is ${decoded.functionName}, not pay or refund`);
  const args = (decoded.args ?? []) as readonly unknown[];
  return { fn: decoded.functionName, amount: args[0] as bigint, memo: String(args[1]), deadline: args[2] as bigint, signature: args[3] as Hex };
}

async function viewAt(ledger: Address, functionName: "nonce" | "payoutCount", block: bigint): Promise<bigint> {
  return (await evmClient().readContract({ address: ledger, abi: QOR_ABI, functionName, blockNumber: block })) as bigint;
}

export type NativeVerdict = { facts: NativeCallFacts; check: NativeCallCheck; lines: string[]; payoutId?: bigint; commitment?: Hex; height: bigint };

/**
 * Re-checks one recorded native call against the chain. Throws on the first disagreement.
 * `pubkey` is the payer's registered ML-DSA-87 key, read from `pqcKeyStatus` by the caller.
 */
export async function verifyNativeRecord(record: NativeCallRecord, doc: QorLedger, pubkey: Uint8Array): Promise<NativeVerdict> {
  if (!record.tx?.hash) throw new Error(`native ${record.scene} has no transaction`);
  if (getAddress(record.ledger) !== doc.ledger || record.ledgerAccount !== doc.ledgerAccount) throw new Error(`native ${record.scene} names another ledger`);
  const facts = readNativeCall(await fetchNativeTx(record.tx.hash, 3));
  const check = checkNativeCall(facts, {
    outcome: record.outcome,
    payer: doc.payerQor,
    ledger: doc.ledger,
    ledgerAccount: doc.ledgerAccount,
    receipts: doc.receipts,
    send: record.send,
  });
  if (!check.ok || !check.calldata) throw new Error(`${record.tx.hash} ${check.reason}`);
  const call = decodeLedgerCall(check.calldata as Hex);
  if (record.call && record.call.signature.toLowerCase() !== call.signature.toLowerCase()) throw new Error(`${record.tx.hash} signature differs from ${nativePath(record.scene)}`);
  const height = BigInt(facts.height);
  const refund = call.fn === "refund";
  const to = refund ? doc.payer : doc.payee;
  const nonceBefore = await viewAt(doc.ledger, "nonce", height - 1n);
  const nonceAfter = await viewAt(doc.ledger, "nonce", height);
  // The payer signed the ledger's nonce as it stood before this block.
  const message = hexToBytes(
    payoutMessage({
      chainId: BigInt(evmClient().chain?.id ?? 0),
      ledger: doc.ledger,
      payer: doc.payer,
      action: refund ? REFUND_QOR : PAY_QOR,
      nonce: nonceBefore,
      deadline: call.deadline,
      to,
      token: NATIVE_QOR,
      amount: call.amount,
      memo: call.memo,
    }),
  );
  if (mldsa87.verify(pubkey, message, hexToBytes(call.signature)) !== true) throw new Error(`${record.tx.hash} the payer's ML-DSA-87 signature does not verify at nonce ${nonceBefore}`);
  const [payee, ledgerBank, payer] = await Promise.all([
    bankDelta(doc.payeeQor, height),
    bankDelta(doc.ledgerAccount, height),
    bankDelta(doc.payerQor, height),
  ]);
  const lines = [`${record.tx.hash} ${check.reason}`, `signature verifies at nonce ${nonceBefore}`];

  if (record.outcome === "rolled-back") {
    if (nonceAfter !== nonceBefore) throw new Error(`${record.tx.hash} nonce moved ${nonceBefore} -> ${nonceAfter} in a rolled-back block`);
    // The payee received nothing, and the ledger kept nothing: not the payout, not the bank send.
    if (payee.delta !== "0") throw new Error(`${record.tx.hash} payee bank changed by ${payee.delta} uqor`);
    if (ledgerBank.delta !== "0") throw new Error(`${record.tx.hash} ledger bank changed by ${ledgerBank.delta} uqor`);
    lines.push(`nonce stayed ${nonceBefore}; bank at ${height}: payee +0, ledger +0${record.send ? ` (the ${record.send.uqor} uqor send was undone)` : ""}, payer ${payer.delta} (the fee)`);
    return { facts, check, lines, height };
  }

  if (nonceAfter !== nonceBefore + 1n) throw new Error(`${record.tx.hash} nonce ${nonceBefore} -> ${nonceAfter}`);
  const payoutId = nonceBefore;
  const stored = await evmClient().readContract({ address: doc.ledger, abi: QOR_ABI, functionName: "payout", args: [payoutId] });
  const commitment = commitmentOf({
    chainId: BigInt(evmClient().chain?.id ?? 0),
    ledger: doc.ledger,
    action: refund ? REFUND_QOR : PAY_QOR,
    to,
    token: NATIVE_QOR,
    amount: call.amount,
    nonce: payoutId,
    signature: call.signature,
  });
  if (getAddress(field(stored, "to", 0)) !== to) throw new Error(`${record.tx.hash} payout ${payoutId} pays ${field(stored, "to", 0)}`);
  if (BigInt(field(stored, "amount", 1)) !== call.amount) throw new Error(`${record.tx.hash} payout ${payoutId} amount ${field(stored, "amount", 1)}`);
  if (field(stored, "commitment", 5).toLowerCase() !== commitment.toLowerCase()) throw new Error(`${record.tx.hash} payout ${payoutId} commitment differs`);
  if (field(stored, "receiptId", 2) !== check.receiptId) throw new Error(`${record.tx.hash} payout stores receipt ${field(stored, "receiptId", 2)}, the tx wrote ${check.receiptId}`);
  if (BigInt(field(stored, "evmBlock", 4)) !== height) throw new Error(`${record.tx.hash} payout evmBlock ${field(stored, "evmBlock", 4)} is not the tx height ${height}`);
  const receipt = await nativeReceipt(doc.receipts, BigInt(check.receiptId ?? "0"));
  if (receipt.sender !== doc.ledgerAccount) throw new Error(`${record.tx.hash} receipt sender ${receipt.sender}`);
  if (receipt.note !== qorNoteOf(payoutId, commitment, call.amount, call.memo)) throw new Error(`${record.tx.hash} receipt note does not match the payout`);
  if (receipt.height !== field(stored, "nativeHeight", 3)) throw new Error(`${record.tx.hash} receipt height ${receipt.height}`);
  const payout = call.amount / UQOR_WEI;
  const recipient = refund ? payer : payee;
  // A refund pays the payer, who also paid the fee: only the payee's change is exact on its own.
  if (!refund && BigInt(payee.delta) !== payout) throw new Error(`${record.tx.hash} payee bank +${payee.delta}, payout ${payout} uqor`);
  const wantLedger = BigInt(record.send?.uqor ?? "0") - payout;
  if (BigInt(ledgerBank.delta) !== wantLedger) throw new Error(`${record.tx.hash} ledger bank ${ledgerBank.delta}, expected ${wantLedger}`);
  lines.push(
    `payout ${payoutId} ${call.fn} ${payout} uqor, receipt ${receipt.id} from the ledger, commitment matches`,
    `bank at ${height}: ${refund ? "payer" : "payee"} ${recipient.delta}, ledger ${ledgerBank.delta}${record.send ? ` (+${record.send.uqor} send, -${payout} payout)` : ""}`,
  );
  return { facts, check, lines, payoutId, commitment, height };
}
