/**
 * Re-checks one recorded Native `MsgCrossVMCall` from the payer into the QOR ledger, in the browser.
 * The fixture names the transaction and the outcome it must show. The verdict comes from the chain:
 * the Native transaction (its messages, its hybrid signature, its two Cross-VM hops and the receipt
 * it wrote), the payer's ML-DSA-87 signature checked against `pqcKeyStatus`, the ledger's nonce
 * before and after the block, the stored payout, the receipt, and the bank balances across the block.
 */
import { mldsa87 } from "@qorechain/pqc";
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, getAddress, hexToBytes, type Address, type Hex } from "viem";
import { CallError, NETWORK, NetworkError, PQC_STATUS, decodeKey, keyData, qorLedgerAbi, type ReadBank, type ReadNative, type Rpc } from "./check";
import { NATIVE_QOR, PAY_QOR, REFUND_QOR, UQOR_WEI, commitmentOf, encodeAuthMessage, qorNoteOf } from "./ledger";
import { checkNativeCall, readNativeCall } from "./native-call";
import type { NativeCallEntry, NativeFixture } from "./native-calls";
import { verifyLedgerReceipt } from "./receipt";

export type ReadNativeTx = (hash: string) => Promise<unknown>;

export type NativeOutcome = "landed" | "rolled-back" | "failed" | "offline";

export type NativeVerdict = {
  scene: number;
  hash: string;
  outcome: NativeOutcome;
  summary: string;
  lines: { label: string; detail: string }[];
};

const CHAIN_ID = 9800n;

function field(value: unknown, name: string, index: number): string {
  if (value && typeof value === "object" && name in value) {
    const named = (value as Record<string, unknown>)[name];
    if (named !== undefined && named !== null) return String(named);
  }
  if (Array.isArray(value) && value[index] !== undefined) return String(value[index]);
  throw new Error(`missing ${name}`);
}

async function hexCall(rpc: Rpc, params: unknown[]): Promise<Hex> {
  let result: unknown;
  try {
    result = await rpc("eth_call", params);
  } catch (error) {
    if (error instanceof CallError || error instanceof NetworkError) throw error;
    throw new NetworkError();
  }
  if (typeof result !== "string" || !/^0x[0-9a-fA-F]*$/.test(result)) throw new NetworkError();
  return result as Hex;
}

async function view(rpc: Rpc, ledger: Address, functionName: "nonce" | "payout", args: readonly unknown[], block: bigint | "latest"): Promise<unknown> {
  const tag = block === "latest" ? "latest" : `0x${block.toString(16)}`;
  const data = await hexCall(rpc, [{ to: ledger, data: encodeFunctionData({ abi: qorLedgerAbi, functionName, args }) }, tag]);
  return decodeFunctionResult({ abi: qorLedgerAbi, functionName, data });
}

export async function verifyNativeCall(
  call: NativeCallEntry,
  fixture: NativeFixture,
  deps: { tx: ReadNativeTx; rpc: Rpc; native: ReadNative; bank: ReadBank },
): Promise<NativeVerdict> {
  const lines: NativeVerdict["lines"] = [];
  const failed = (summary: string): NativeVerdict => ({ scene: call.scene, hash: call.hash, outcome: "failed", summary, lines });
  try {
    const ledger = getAddress(fixture.ledger);
    const payer = getAddress(fixture.payer.evm);
    const payee = getAddress(fixture.payee.evm);
    const facts = readNativeCall(await deps.tx(call.hash));
    if (facts.hash !== call.hash) return failed("The testnet returned a different transaction.");
    const check = checkNativeCall(facts, {
      outcome: call.outcome,
      payer: fixture.payer.qor,
      ledger: fixture.ledger,
      ledgerAccount: fixture.ledgerAccount,
      receipts: fixture.receipts,
      send: call.send,
    });
    for (const line of check.lines) lines.push({ label: line.label, detail: `${line.ok ? "" : "Does not match: "}${line.detail}` });
    if (!check.ok || !check.calldata) return failed(check.reason);

    const decoded = decodeFunctionData({ abi: qorLedgerAbi, data: check.calldata as Hex });
    if (decoded.functionName !== "pay" && decoded.functionName !== "refund") return failed("The call is not pay or refund.");
    const args = [...(decoded.args ?? [])];
    const amount = args[0] as bigint;
    const memo = String(args[1]);
    const deadline = args[2] as bigint;
    const signature = args[3] as Hex;
    const refund = decoded.functionName === "refund";
    const to = refund ? payer : payee;
    const action = refund ? REFUND_QOR : PAY_QOR;
    const uqor = amount / UQOR_WEI;
    lines.push({ label: "Ledger call", detail: `${decoded.functionName} ${uqor.toString()} uqor${memo ? ` · ${memo.length > 24 ? `${memo.slice(0, 12)}… (${memo.length} characters)` : memo}` : ""}` });

    const height = BigInt(facts.height);
    const key = decodeKey(await hexCall(deps.rpc, [{ to: PQC_STATUS, data: keyData(payer) }, "latest"]));
    if (!key) return failed("The payer key is not a registered ML-DSA-87 key.");
    const nonceBefore = BigInt(String(await view(deps.rpc, ledger, "nonce", [], height - 1n)));
    const nonceAfter = BigInt(String(await view(deps.rpc, ledger, "nonce", [], height)));
    const message = encodeAuthMessage({ chainId: CHAIN_ID, ledger, payer, action, nonce: nonceBefore, deadline, to, token: NATIVE_QOR, amount, memo });
    const verifies = mldsa87.verify(key, hexToBytes(message), hexToBytes(signature)) === true;
    lines.push({ label: "Signature", detail: verifies ? `The payer's ML-DSA-87 signature verifies at nonce ${nonceBefore.toString()}.` : "The signature does not verify." });
    if (!verifies) return failed("The payer's signature does not verify at the ledger's nonce.");

    const delta = async (account: string) => (await deps.bank(account, height)) - (await deps.bank(account, height - 1n));
    const [payeeDelta, ledgerDelta] = await Promise.all([delta(fixture.payee.qor), delta(fixture.ledgerAccount)]);
    const sent = BigInt(call.send?.uqor ?? "0");
    const bankLine = `payee ${payeeDelta >= 0n ? "+" : ""}${payeeDelta.toString()} uqor, ledger ${ledgerDelta >= 0n ? "+" : ""}${ledgerDelta.toString()} uqor at height ${height.toString()}`;

    if (call.outcome === "rolled-back") {
      lines.push({ label: "Ledger nonce", detail: `${nonceBefore.toString()} before and ${nonceAfter.toString()} after the block` });
      lines.push({ label: "Native bank", detail: bankLine });
      if (nonceAfter !== nonceBefore) return failed("The ledger's nonce moved in a block that refused the call.");
      if (payeeDelta !== 0n || ledgerDelta !== 0n) return failed("A balance moved in a block that refused the call.");
      return {
        scene: call.scene,
        hash: call.hash,
        outcome: "rolled-back",
        summary: `${check.reason}${sent ? ` The ${sent.toString()} uqor bank send in the same transaction was undone too.` : ""}`,
        lines,
      };
    }

    if (nonceAfter !== nonceBefore + 1n) return failed("The ledger's nonce did not move by one in this block.");
    const stored = await view(deps.rpc, ledger, "payout", [nonceBefore], "latest");
    const commitment = commitmentOf({ chainId: CHAIN_ID, ledger, action, to, token: NATIVE_QOR, amount, nonce: nonceBefore, signature });
    if (getAddress(field(stored, "to", 0)) !== to || BigInt(field(stored, "amount", 1)) !== amount) return failed("The stored payout is not this call.");
    if (field(stored, "commitment", 5).toLowerCase() !== commitment.toLowerCase()) return failed("The stored commitment does not match the signed call.");
    if (field(stored, "receiptId", 2) !== check.receiptId) return failed("The stored receipt id is not the receipt this transaction wrote.");
    if (BigInt(field(stored, "evmBlock", 4)) !== height) return failed("The stored block is not this transaction's block.");
    const row = await deps.native(BigInt(check.receiptId ?? "0"));
    const receipt = verifyLedgerReceipt(row, fixture.ledgerAccount, { id: check.receiptId, note: qorNoteOf(nonceBefore, commitment, amount, memo), height: field(stored, "nativeHeight", 3) });
    lines.push({ label: "Native receipt", detail: `${receipt.ok ? "" : "Rejected: "}${row.id} from ${row.sender}` });
    if (!receipt.ok) return failed(receipt.reason);
    lines.push({ label: "Native bank", detail: bankLine });
    if (!refund && payeeDelta !== uqor) return failed(`The payee's bank change is ${payeeDelta.toString()} uqor, and the payout is ${uqor.toString()} uqor.`);
    if (ledgerDelta !== sent - uqor) return failed(`The ledger's bank change is ${ledgerDelta.toString()} uqor, expected ${(sent - uqor).toString()}.`);
    return {
      scene: call.scene,
      hash: call.hash,
      outcome: "landed",
      summary: `One Native transaction: ${sent ? `the bank send and ` : ""}the payout and receipt ${row.id} all landed.`,
      lines,
    };
  } catch (error) {
    if (error instanceof NetworkError || error instanceof CallError) return { scene: call.scene, hash: call.hash, outcome: "offline", summary: NETWORK, lines: [] };
    const message = error instanceof Error ? error.message : "The check failed.";
    return failed(message.split("\n")[0]?.slice(0, 280) ?? "The check failed.");
  }
}
