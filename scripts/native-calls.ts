/**
 * The Native → EVM path into the deployed QOR ledger: `npm run native -- <1-4> [--simulate | --broadcast]`.
 *
 * The payer's own account (ledger-payer) signs one Native transaction with its secp256k1 and ML-DSA-87
 * keys. `x/crossvm` runs `HavenLedgerQor.pay` on the EVM as the payer's 0x address, and the ledger's
 * bridge call writes the `qday-receipts` receipt as the ledger's own qor1, all in that transaction.
 * No relayer, no EVM window, no EVM transaction.
 *
 * 1 MsgCrossVMCall: pay the payee 0.1 QOR
 * 2 MsgCrossVMCall: a note the receipt book refuses — the block refuses the whole transaction
 * 3 MsgSend 0.5 QOR to the ledger + MsgCrossVMCall: pay 0.2 QOR — both kept
 * 4 MsgSend 0.5 QOR to the ledger + MsgCrossVMCall: pay 10 QOR — InsufficientBalance after the Native
 *   receipt was written; the receipt and the bank send are both undone
 *
 * Default: prints the plan and reads the chain only. No key is read, nothing is signed or sent.
 * --simulate: reads ledger-payer's keys, signs in memory and runs the chain's /simulate. Nothing is sent.
 * --broadcast: the same checks, then sends. A finished record throws "already ran".
 */
import { readMlDsaKey, requireMlDsaKey, testnetClient } from "haven-pq-kit/keydir";
import { BaseError, RawContractError, decodeErrorResult, encodeFunctionData, getAddress, hexToBytes, type Abi, type Address, type Hex } from "viem";
import { NATIVE_QOR, PAY_QOR, commitmentOf, qorNoteOf, signPayout } from "../src/ts/ledger.js";
import { evmClient, loadAccount } from "./lib/chain.js";
import { UQOR_WEI, bankDelta, bankUqor, nativeCount, nativeReceipt } from "./lib/native.js";
import { BROADCAST, formatUqor, loadJson, planOnly, qorArtifact, qorLedgerDoc, saveJson, type QorLedger } from "./lib/qor.js";
import {
  FAIL_GAS,
  MAX_GAS,
  bankSendMsg,
  crossVmCallMsg,
  feeFor,
  fetchNativeTx,
  nativePath,
  sendNative,
  simulateNative,
  verifyNativeRecord,
  type NativeCallRecord,
} from "./lib/xvm.js";

const SIMULATE = process.argv.includes("--simulate");
const QOR = 1_000_000n * UQOR_WEI;
const HOUR = 3600n;
const { abi } = qorArtifact();
const ERRORS: Abi = [...abi.filter((item) => item.type === "error"), { type: "error", name: "Error", inputs: [{ name: "message", type: "string" }] }];

type Scene = {
  title: string;
  outcome: "landed" | "rolled-back";
  amountWei: bigint;
  memo: string;
  sendUqor?: bigint;
  /** For a call that must fail: `eth_call` from the payer must revert with this. */
  reason?: (name: string, text: string) => boolean;
  reasonText?: string;
  requires?: number;
};

const SCENES: Record<number, Scene> = {
  1: { title: "MsgCrossVMCall: pay the payee 0.1 QOR", outcome: "landed", amountWei: QOR / 10n, memo: "native 1" },
  2: {
    title: "MsgCrossVMCall with a note the receipt book refuses",
    outcome: "rolled-back",
    amountWei: UQOR_WEI,
    memo: "a".repeat(60),
    reason: (_name, text) => text.includes("the note must be 1 to 140 characters"),
    reasonText: "the note must be 1 to 140 characters",
    requires: 1,
  },
  3: { title: "MsgSend 0.5 QOR to the ledger + MsgCrossVMCall: pay the payee 0.2 QOR", outcome: "landed", amountWei: QOR / 5n, memo: "native 3", sendUqor: 500_000n, requires: 2 },
  4: {
    title: "MsgSend 0.5 QOR to the ledger + MsgCrossVMCall: pay 10 QOR the ledger does not hold",
    outcome: "rolled-back",
    amountWei: 10n * QOR,
    memo: "",
    sendUqor: 500_000n,
    reason: (name) => name === "InsufficientBalance",
    reasonText: "InsufficientBalance",
    requires: 3,
  },
};

function hexData(value: unknown): Hex | undefined {
  if (typeof value === "string" && value.startsWith("0x")) return value as Hex;
  if (value && typeof value === "object" && "data" in value) return hexData(value.data);
  return undefined;
}

/** `eth_call` of the ledger call from the payer's 0x address, as `x/crossvm` will run it. */
async function preview(doc: QorLedger, data: Hex): Promise<{ reverted: false } | { reverted: true; name: string; text: string }> {
  try {
    await evmClient().call({ account: doc.payer, to: doc.ledger, data });
    return { reverted: false };
  } catch (error) {
    let revert: Hex | undefined;
    if (error instanceof BaseError) {
      const raw = error.walk((candidate) => candidate instanceof RawContractError);
      revert = raw instanceof RawContractError ? hexData(raw.data) : undefined;
      if (!revert) {
        const carrier = error.walk((candidate) => hexData((candidate as { data?: unknown } | null)?.data) !== undefined);
        revert = carrier ? hexData((carrier as { data?: unknown }).data) : undefined;
      }
    }
    if (!revert) throw new Error(`eth_call failed without revert data: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
    try {
      const decoded = decodeErrorResult({ abi: ERRORS, data: revert });
      const text = (decoded.args ?? []).map(String).join(" ");
      return { reverted: true, name: decoded.errorName, text: text || decoded.errorName };
    } catch {
      return { reverted: true, name: `undecoded:${revert.slice(0, 10)}`, text: revert.slice(0, 10) };
    }
  }
}

async function state(doc: QorLedger): Promise<NonNullable<NativeCallRecord["before"]>> {
  const client = evmClient();
  const [nonce, payoutCount, receiptCount, ledgerUqor, payeeUqor, payerUqor] = await Promise.all([
    client.readContract({ address: doc.ledger, abi, functionName: "nonce" }) as Promise<bigint>,
    client.readContract({ address: doc.ledger, abi, functionName: "payoutCount" }) as Promise<bigint>,
    nativeCount(doc.receipts),
    bankUqor(doc.ledgerAccount),
    bankUqor(doc.payeeQor),
    bankUqor(doc.payerQor),
  ]);
  return {
    nonce: nonce.toString(),
    payoutCount: payoutCount.toString(),
    receiptCount,
    ledgerUqor: ledgerUqor.toString(),
    payeeUqor: payeeUqor.toString(),
    payerUqor: payerUqor.toString(),
  };
}

function stateLines(now: NonNullable<NativeCallRecord["before"]>, doc: QorLedger): string[] {
  return [
    `ledger ${doc.ledger} / ${doc.ledgerAccount}: nonce ${now.nonce}, payoutCount ${now.payoutCount}, bank ${formatUqor(BigInt(now.ledgerUqor))}`,
    `payer ${doc.payerQor} bank ${formatUqor(BigInt(now.payerUqor))}; payee ${doc.payeeQor} bank ${formatUqor(BigInt(now.payeeUqor))}`,
    `qday-receipts count ${now.receiptCount}`,
  ];
}

function requireOk(scene: number): void {
  const prior = loadJson<Partial<NativeCallRecord>>(nativePath(scene), {});
  if (!prior.ok) throw new Error(`native ${scene} has not finished; run it first`);
}

function checkFunds(scene: Scene, now: NonNullable<NativeCallRecord["before"]>): void {
  const held = BigInt(now.ledgerUqor) + (scene.sendUqor ?? 0n);
  const amount = scene.amountWei / UQOR_WEI;
  if (scene.outcome === "landed" && held < amount) throw new Error(`the ledger would hold ${held} uqor, below the ${amount} uqor payout`);
  if (scene.reasonText === "InsufficientBalance" && held >= amount) throw new Error(`the ledger would hold ${held} uqor, enough for ${amount}: the twin would not fail`);
  const spend = (scene.sendUqor ?? 0n) + feeFor(MAX_GAS);
  if (BigInt(now.payerUqor) < spend) throw new Error(`the payer holds ${now.payerUqor} uqor, below ${spend}`);
}

async function plan(n: number, scene: Scene, doc: QorLedger): Promise<void> {
  const now = await state(doc);
  checkFunds(scene, now);
  const amount = scene.amountWei / UQOR_WEI;
  const nonce = BigInt(now.nonce);
  const sendLine = scene.sendUqor ? [`message 0: MsgSend ${formatUqor(scene.sendUqor)} from the payer to the ledger ${doc.ledgerAccount}`] : [];
  const lines = [
    `native ${n}: ${scene.title}`,
    `one Native transaction from ledger-payer ${doc.payerQor}, signed hybrid (secp256k1 + ML-DSA-87); no relayer, no EVM window`,
    ...sendLine,
    `message ${scene.sendUqor ? 1 : 0}: MsgCrossVMCall target_vm evm → ${doc.ledger} pay(${scene.amountWei} wei = ${amount} uqor, memo "${scene.memo.length > 20 ? `${scene.memo.slice(0, 8)}… (${scene.memo.length} chars)` : scene.memo}", deadline now+1h, ML-DSA-87 signature over nonce ${nonce})`,
  ];
  if (scene.outcome === "landed") {
    lines.push(
      `expect: code 0; the ledger writes receipt #${now.receiptCount + 1} or later as ${doc.ledgerAccount} with note "haven-ledger v1 n=${nonce} c=0x… a=${amount}uqor m=${scene.memo}"`,
      `expect: payee bank +${amount} uqor and ledger bank ${scene.sendUqor ? `+${scene.sendUqor - amount}` : `-${amount}`} uqor at the tx height; nonce ${nonce} -> ${nonce + 1n}`,
      `gas: simulated at send time x1.3 (about 1,830,000 simulated on 30 Nov 2026), at most ${MAX_GAS}; fee at 0.15 uqor/gas, at most ${formatUqor(feeFor(MAX_GAS))}`,
    );
  } else {
    lines.push(
      `expect: the block refuses the transaction (non-zero code, crossvm) for ${scene.reasonText}; the payer pays the fee and nothing else`,
      `expect: nonce stays ${nonce}; no receipt from the ledger; payee bank +0 and ledger bank +0 at the tx height${scene.sendUqor ? " (the bank send is undone with the call)" : ""}`,
      `gas limit ${FAIL_GAS}; fee ${formatUqor(feeFor(FAIL_GAS))}, charged although it fails`,
    );
  }
  lines.push(...stateLines(now, doc), `writes ${nativePath(n)}`);
  planOnly(lines);
  console.log("Or -- --simulate to sign in memory and run the chain's /simulate without sending.");
}

async function run(n: number): Promise<void> {
  const scene = SCENES[n];
  if (!scene) throw new Error("usage: npm run native -- <1-4> [--simulate | --broadcast]");
  const path = nativePath(n);
  const doc = qorLedgerDoc();
  const record = loadJson<NativeCallRecord>(path, {
    network: "qorechain-diana",
    scene: n,
    ok: false,
    outcome: scene.outcome,
    title: scene.title,
    ledger: doc.ledger,
    ledgerAccount: doc.ledgerAccount,
    payer: { qor: doc.payerQor, evm: doc.payer },
    payee: { qor: doc.payeeQor, evm: doc.payee },
    receipts: doc.receipts,
    ...(scene.sendUqor ? { send: { uqor: scene.sendUqor.toString() } } : {}),
  });
  if (record.ok) throw new Error("already ran");
  // The order matters on chain (nonces, balances); a plan or a simulation may look ahead.
  if (scene.requires && BROADCAST) requireOk(scene.requires);
  if (!BROADCAST && !SIMULATE) {
    if (record.tx?.hash) throw new Error(`${path} has a sent transaction; finish it with --broadcast`);
    await plan(n, scene, doc);
    return;
  }

  const key = await readMlDsaKey(testnetClient(), doc.payer);
  requireMlDsaKey(key);
  const pubkey = hexToBytes(key.pubkey);

  if (!record.tx?.hash) {
    const payer = await loadAccount("ledger-payer");
    if (getAddress(payer.evm) !== doc.payer || payer.cosmos !== doc.payerQor) throw new Error("ledger-payer key does not match the ledger's payer");
    const before = await state(doc);
    checkFunds(scene, before);
    const nonce = BigInt(before.nonce);
    const deadline = (await evmClient().getBlock()).timestamp + HOUR;
    const signature = signPayout(payer.pqc.secretKey, {
      chainId: BigInt(evmClient().chain?.id ?? 0),
      ledger: doc.ledger,
      payer: doc.payer,
      action: PAY_QOR,
      nonce,
      deadline,
      to: doc.payee,
      token: NATIVE_QOR,
      amount: scene.amountWei,
      memo: scene.memo,
    });
    const data = encodeFunctionData({ abi, functionName: "pay", args: [scene.amountWei, scene.memo, deadline, signature] });
    const messages = [...(scene.sendUqor ? [bankSendMsg(payer.cosmos, doc.ledgerAccount, scene.sendUqor)] : []), crossVmCallMsg(payer.cosmos, doc.ledger, data)];
    const callIndex = messages.length - 1;

    // The ledger call alone, from the payer's 0x address. A bank send before it only adds QOR.
    const previewed = await preview(doc, data);
    const simulated = await simulateNative(payer, messages);
    let gas: bigint;
    if (scene.outcome === "landed") {
      if (previewed.reverted) throw new Error(`eth_call reverts ${previewed.name} ${previewed.text}; not sending a call that must land`);
      if (!simulated.ok) throw new Error(`simulate refused: ${simulated.error}`);
      const commitment = commitmentOf({ chainId: 9800n, ledger: doc.ledger, action: PAY_QOR, to: doc.payee, token: NATIVE_QOR, amount: scene.amountWei, nonce, signature });
      const note = qorNoteOf(nonce, commitment, scene.amountWei, scene.memo);
      if (note.length > 140) throw new Error(`the note is ${note.length} characters, over the book's limit`);
      gas = (simulated.gasUsed * 13n + 9n) / 10n;
      if (gas > MAX_GAS) throw new Error(`simulated ${simulated.gasUsed} gas; x1.3 is above ${MAX_GAS}`);
      record.preflight = { simulatedGas: simulated.gasUsed.toString(), gas: gas.toString(), fee: feeFor(gas).toString() };
    } else {
      if (!previewed.reverted) throw new Error("eth_call succeeded; not sending a call that must fail");
      if (!scene.reason?.(previewed.name, previewed.text)) throw new Error(`eth_call reverts ${previewed.name} ${previewed.text}, not ${scene.reasonText}`);
      if (simulated.ok) throw new Error("simulate succeeded; not sending a call that must fail");
      if (!simulated.error.includes(`message index: ${callIndex}`)) throw new Error(`simulate failed elsewhere: ${simulated.error}`);
      gas = FAIL_GAS;
      record.expectedReason = `${previewed.name} ${previewed.text}`.trim();
      record.preflight = { simulateError: simulated.error, gas: gas.toString(), fee: feeFor(gas).toString() };
    }
    console.log(`preflight ok: ${record.preflight.simulatedGas ? `simulated ${record.preflight.simulatedGas} gas` : `simulate refused message ${callIndex}; eth_call reverts ${record.expectedReason}`}`);
    if (SIMULATE) {
      console.log(`--simulate: nothing was sent. --broadcast would send with gas ${gas} and fee ${formatUqor(feeFor(gas))}.`);
      return;
    }
    record.before = before;
    record.call = { fn: "pay", amount: scene.amountWei.toString(), memo: scene.memo, deadline: deadline.toString(), nonce: nonce.toString(), signature };
    const sent = await sendNative(payer, messages, gas);
    record.tx = { hash: sent.hash, code: sent.code, height: sent.height?.toString() };
    saveJson(path, record);
    console.log(`${sent.hash} code ${sent.code} height ${sent.height ?? "?"}`);
  } else if (SIMULATE) {
    throw new Error(`${path} has a sent transaction; finish it with --broadcast`);
  }

  // Finish: what the block says, then everything re-read from the chain.
  const txBody = (await fetchNativeTx(record.tx!.hash)) as { tx_response?: Record<string, unknown> };
  const response = txBody.tx_response ?? {};
  record.tx = {
    hash: record.tx!.hash,
    height: String(response.height ?? ""),
    code: Number(response.code ?? 0),
    codespace: String(response.codespace ?? ""),
    gasUsed: String(response.gas_used ?? ""),
    gasWanted: String(response.gas_wanted ?? ""),
    fee: record.preflight?.fee,
    rawLog: String(response.raw_log ?? "").slice(0, 500),
  };
  const verdict = await verifyNativeRecord(record, doc, pubkey);
  const after = await state(doc);
  record.after = after;
  if (scene.outcome === "landed" && verdict.payoutId !== undefined) {
    const receipt = await nativeReceipt(doc.receipts, BigInt(verdict.check.receiptId ?? "0"));
    const stored = await evmClient().readContract({ address: doc.ledger, abi, functionName: "payout", args: [verdict.payoutId] });
    const row = stored as { to: Address; amount: bigint; receiptId: bigint; nativeHeight: bigint; evmBlock: bigint; commitment: Hex };
    record.receipt = receipt;
    record.payout = {
      id: verdict.payoutId.toString(),
      to: row.to,
      amount: row.amount.toString(),
      receiptId: row.receiptId.toString(),
      nativeHeight: row.nativeHeight.toString(),
      evmBlock: row.evmBlock.toString(),
      commitment: row.commitment,
    };
  }
  const height = BigInt(record.tx.height ?? "0");
  record.bank = {
    payee: await bankDelta(doc.payeeQor, height),
    ledger: await bankDelta(doc.ledgerAccount, height),
    payer: await bankDelta(doc.payerQor, height),
  };
  record.ok = true;
  record.ranAt = new Date().toISOString();
  saveJson(path, record);
  for (const line of verdict.lines) console.log(line);
}

function publicError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/0x[0-9a-fA-F]{80,}/g, "0x…").split("\n")[0]?.slice(0, 500) ?? "failed";
}

const scene = Number(process.argv.find((arg, index) => index >= 2 && /^[0-9]+$/.test(arg)) ?? "");
run(scene).catch((error: unknown) => {
  console.error(publicError(error));
  process.exit(1);
});
