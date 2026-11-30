import { readFileSync } from "node:fs";
import { mldsa87 } from "@qorechain/pqc";
import { bytesToHex, encodeAbiParameters, encodeFunctionData, encodeFunctionResult, getAddress, hexToBytes, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { evmToQor } from "./bech32";
import { NETWORK, NetworkError, PQC_STATUS, keyData, qorLedgerAbi, type NativeReceipt, type ReadBank, type Rpc } from "./check";
import { verifyNativeCall } from "./check-native";
import { NATIVE_QOR, PAY_QOR, UQOR_WEI, commitmentOf, encodeAuthMessage, qorNoteOf } from "./ledger";
import { hasNativeCalls, nativeBankAccounts, nativeCalls, nativeHashes, type NativeCallEntry, type NativeFixture } from "./native-calls";

const LEDGER = getAddress("0x3333333333333333333333333333333333333333");
const PAYER = getAddress("0x1111111111111111111111111111111111111111");
const PAYEE = getAddress("0x2222222222222222222222222222222222222222");
const RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";
const LEDGER_QOR = evmToQor(LEDGER);
const PAYER_QOR = evmToQor(PAYER);
const PAYEE_QOR = evmToQor(PAYEE);
const HEIGHT = 11_100_000n;
const DEADLINE = 1_795_500_000n;
const HASH = "CD".repeat(32);
const NONCE = 2n;

/** A throwaway test key from a fixed seed. Never a real account's key. */
const key = mldsa87.keygen(new Uint8Array(32).fill(9));

const FIXTURE: NativeFixture = {
  recordedOn: "1 December 2026",
  network: "qorechain-diana",
  chainId: 9800,
  ledger: LEDGER,
  ledgerAccount: LEDGER_QOR,
  payer: { qor: PAYER_QOR, evm: PAYER },
  payee: { qor: PAYEE_QOR, evm: PAYEE },
  receipts: RECEIPTS,
  calls: [],
};

type World = {
  outcome: "landed" | "rolled-back";
  amount: bigint;
  memo: string;
  send?: bigint;
  /** Overrides, to show each check bites. */
  signer?: Uint8Array;
  nonceAfter?: bigint;
  payeeDelta?: bigint;
  ledgerDelta?: bigint;
  receiptSender?: string;
  hybrid?: boolean;
};

const event = (type: string, attrs: Record<string, string>) => ({ type, attributes: Object.entries(attrs).map(([k, value]) => ({ key: k, value })) });

function world(w: World) {
  const signer = w.signer ?? key.secretKey;
  const message = encodeAuthMessage({ chainId: 9800n, ledger: LEDGER, payer: PAYER, action: PAY_QOR, nonce: NONCE, deadline: DEADLINE, to: PAYEE, token: NATIVE_QOR, amount: w.amount, memo: w.memo });
  const signature = bytesToHex(mldsa87.sign(signer, hexToBytes(message)));
  const calldata = encodeFunctionData({ abi: qorLedgerAbi, functionName: "pay", args: [w.amount, w.memo, DEADLINE, signature] });
  const commitment = commitmentOf({ chainId: 9800n, ledger: LEDGER, action: PAY_QOR, to: PAYEE, token: NATIVE_QOR, amount: w.amount, nonce: NONCE, signature });
  const messages: unknown[] = [];
  if (w.send) messages.push({ "@type": "/cosmos.bank.v1beta1.MsgSend", from_address: PAYER_QOR, to_address: LEDGER_QOR, amount: [{ denom: "uqor", amount: w.send.toString() }] });
  messages.push({
    "@type": "/qorechain.crossvm.v1.MsgCrossVMCall",
    sender: PAYER_QOR,
    source_vm: "cosmwasm",
    target_vm: "evm",
    target_contract: LEDGER,
    payload: Buffer.from(hexToBytes(calldata)).toString("base64"),
    funds: [],
    async: false,
  });
  const index = String(messages.length - 1);
  const landed = w.outcome === "landed";
  const body = {
    tx: {
      body: { messages, extension_options: w.hybrid === false ? [] : [{ "@type": "/qorechain.pqc.v1.PQCHybridSignature" }] },
      auth_info: { fee: { amount: [{ denom: "uqor", amount: "390000" }] } },
    },
    tx_response: {
      txhash: HASH,
      height: HEIGHT.toString(),
      code: landed ? 0 : 14,
      codespace: landed ? "" : "crossvm",
      raw_log: "",
      events: landed
        ? [
            event("crossvm_request", { message_id: "i", source_vm: "evm", target_vm: "cosmwasm", target_contract: RECEIPTS, sender: LEDGER_QOR, msg_index: index }),
            event("crossvm_response", { message_id: "i", status: "executed", msg_index: index }),
            event("wasm", { _contract_address: RECEIPTS, action: "record", id: "90", sender: LEDGER_QOR, msg_index: index }),
            event("crossvm_request", { message_id: "o", source_vm: "native", target_vm: "evm", target_contract: LEDGER, sender: PAYER_QOR, msg_index: index }),
            event("crossvm_response", { message_id: "o", status: "executed", msg_index: index }),
          ]
        : [],
    },
  };
  const status = encodeAbiParameters([{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }], [true, 1, bytesToHex(key.publicKey), true]);
  const nonceAfter = w.nonceAfter ?? (landed ? NONCE + 1n : NONCE);
  const rpc: Rpc = async (method, params) => {
    if (method !== "eth_call") throw new NetworkError();
    const call = params[0] as { to: string; data: Hex };
    const tag = params[1];
    if (call.to.toLowerCase() === PQC_STATUS && call.data === keyData(PAYER)) return status;
    if (call.data === encodeFunctionData({ abi: qorLedgerAbi, functionName: "nonce" })) {
      if (tag === `0x${(HEIGHT - 1n).toString(16)}`) return encodeFunctionResult({ abi: qorLedgerAbi, functionName: "nonce", result: NONCE });
      if (tag === `0x${HEIGHT.toString(16)}`) return encodeFunctionResult({ abi: qorLedgerAbi, functionName: "nonce", result: nonceAfter });
    }
    if (call.data === encodeFunctionData({ abi: qorLedgerAbi, functionName: "payout", args: [NONCE] })) {
      return encodeFunctionResult({
        abi: qorLedgerAbi,
        functionName: "payout",
        result: { to: PAYEE, amount: w.amount, receiptId: 90n, nativeHeight: HEIGHT, evmBlock: HEIGHT, commitment },
      });
    }
    throw new NetworkError();
  };
  const native = async (id: bigint): Promise<NativeReceipt> => {
    if (id !== 90n) throw new NetworkError();
    return { id: "90", sender: w.receiptSender ?? LEDGER_QOR, note: qorNoteOf(NONCE, commitment, w.amount, w.memo), height: HEIGHT.toString() };
  };
  const uqor = w.amount / UQOR_WEI;
  const deltas: Record<string, bigint> = {
    [PAYEE_QOR]: w.payeeDelta ?? (landed ? uqor : 0n),
    [LEDGER_QOR]: w.ledgerDelta ?? (landed ? (w.send ?? 0n) - uqor : 0n),
  };
  const bank: ReadBank = async (account, height) => 5_000_000n + (height === HEIGHT ? (deltas[account] ?? 0n) : 0n);
  const entry: NativeCallEntry = { scene: 1, title: "t", hash: HASH, outcome: w.outcome, ...(w.send ? { send: { uqor: w.send.toString() } } : {}), record: "" };
  return { deps: { tx: async (hash: string) => (hash === HASH ? body : Promise.reject(new NetworkError())), rpc, native, bank }, entry };
}

const TENTH = 100_000n * UQOR_WEI;

describe("verifyNativeCall", () => {
  it("accepts a landed MsgCrossVMCall: signature, payout, receipt and payee bank all agree", async () => {
    const { deps, entry } = world({ outcome: "landed", amount: TENTH, memo: "native 1" });
    const verdict = await verifyNativeCall(entry, FIXTURE, deps);
    expect(verdict.outcome).toBe("landed");
    expect(verdict.lines.map((line) => line.label)).toEqual(expect.arrayContaining(["Signed", "Native → EVM", "EVM → Native", "Signature", "Native receipt", "Native bank"]));
  });

  it("accepts the bank send and the call landing together", async () => {
    const { deps, entry } = world({ outcome: "landed", amount: 2n * TENTH, memo: "native 3", send: 500_000n });
    const verdict = await verifyNativeCall(entry, FIXTURE, deps);
    expect(verdict.outcome).toBe("landed");
    expect(verdict.summary).toMatch(/bank send and the payout/);
  });

  it("accepts a twin that the block refused whole, the bank send included", async () => {
    const { deps, entry } = world({ outcome: "rolled-back", amount: 100n * TENTH, memo: "", send: 500_000n });
    const verdict = await verifyNativeCall(entry, FIXTURE, deps);
    expect(verdict.outcome).toBe("rolled-back");
    expect(verdict.summary).toMatch(/500000 uqor bank send .* undone/);
  });

  it("fails a twin whose bank send was kept", async () => {
    const { deps, entry } = world({ outcome: "rolled-back", amount: 100n * TENTH, memo: "", send: 500_000n, ledgerDelta: 500_000n });
    expect((await verifyNativeCall(entry, FIXTURE, deps)).outcome).toBe("failed");
  });

  it("fails a twin that moved the nonce", async () => {
    const { deps, entry } = world({ outcome: "rolled-back", amount: TENTH, memo: "", nonceAfter: NONCE + 1n });
    expect((await verifyNativeCall(entry, FIXTURE, deps)).outcome).toBe("failed");
  });

  it("fails a signature from another key, a classical-only transaction, a foreign receipt or a short bank change", async () => {
    const other = mldsa87.keygen(new Uint8Array(32).fill(3)).secretKey;
    for (const override of [{ signer: other }, { hybrid: false }, { receiptSender: PAYER_QOR }, { payeeDelta: 1n }] as Partial<World>[]) {
      const { deps, entry } = world({ outcome: "landed", amount: TENTH, memo: "native 1", ...override });
      expect((await verifyNativeCall(entry, FIXTURE, deps)).outcome).toBe("failed");
    }
  });

  it("reports an unreachable testnet as such, never as a pass", async () => {
    const { deps, entry } = world({ outcome: "landed", amount: TENTH, memo: "native 1" });
    const verdict = await verifyNativeCall(entry, FIXTURE, { ...deps, tx: async () => Promise.reject(new NetworkError()) });
    expect(verdict.outcome).toBe("offline");
    expect(verdict.summary).toBe(NETWORK);
  });
});

describe("the native fixture", () => {
  it("names the deployed QOR ledger and lists only Native hashes", () => {
    const qor = JSON.parse(readFileSync(new URL("./fixtures/scenes-qor.json", import.meta.url), "utf8")) as { ledger: string; ledgerAccount: string };
    expect(nativeCalls.ledger).toBe(qor.ledger);
    expect(nativeCalls.ledgerAccount).toBe(qor.ledgerAccount);
    expect(nativeHashes().length).toBe(nativeCalls.calls.length);
    if (!hasNativeCalls()) expect(nativeBankAccounts()).toEqual([]);
  });

  it("uses the same native-call reader as src/ts/native-call.ts", () => {
    const page = readFileSync(new URL("./native-call.ts", import.meta.url), "utf8");
    const root = readFileSync(new URL("../../../src/ts/native-call.ts", import.meta.url), "utf8");
    expect(page).toBe(root);
  });
});

