import { describe, expect, it } from "vitest";
import { base64ToHex, checkNativeCall, readNativeCall, type NativeCallExpect } from "./native-call.js";

const PAYER = "qor1fw43p6292ljewm7l2hxtu47jd8v66hmkyajz4q";
const LEDGER = "0x087180B80f356AAFB772b091fa7CE5C03675919b";
const LEDGER_QOR = "qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3";
const RECEIPTS = "qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8";
const HASH = "AB".repeat(32);
const PAYLOAD = Buffer.from([0xa9, 0x05, 0x9c, 0xbb]).toString("base64");

const event = (type: string, attrs: Record<string, string>) => ({
  type,
  attributes: Object.entries(attrs).map(([key, value]) => ({ key, value, index: true })),
});

type Shape = { code?: number; send?: string; hybrid?: boolean; sender?: string; target?: string; recordSender?: string; noInner?: boolean; extraRecord?: boolean };

/** A REST `GetTxResponse` shaped like the Diana node's answer for a Native → EVM call. */
function body(shape: Shape = {}) {
  const messages: unknown[] = [];
  if (shape.send) {
    messages.push({ "@type": "/cosmos.bank.v1beta1.MsgSend", from_address: PAYER, to_address: LEDGER_QOR, amount: [{ denom: "uqor", amount: shape.send }] });
  }
  messages.push({
    "@type": "/qorechain.crossvm.v1.MsgCrossVMCall",
    sender: shape.sender ?? PAYER,
    source_vm: "cosmwasm",
    target_vm: "evm",
    target_contract: shape.target ?? LEDGER,
    payload: PAYLOAD,
    funds: [],
    async: false,
  });
  const index = String(messages.length - 1);
  const code = shape.code ?? 0;
  const events =
    code !== 0
      ? []
      : [
          event("crossvm_request", { message_id: "inner", source_vm: "evm", target_vm: "cosmwasm", target_contract: RECEIPTS, sender: LEDGER_QOR, msg_index: index }),
          event("crossvm_response", { message_id: "inner", status: "executed", msg_index: index }),
          event("wasm", { _contract_address: RECEIPTS, action: "record", id: "83", sender: shape.recordSender ?? LEDGER_QOR, msg_index: index }),
          ...(shape.extraRecord ? [event("wasm", { _contract_address: RECEIPTS, action: "record", id: "84", sender: LEDGER_QOR, msg_index: index })] : []),
          event("crossvm_request", { message_id: "outer", source_vm: "native", target_vm: "evm", target_contract: LEDGER, sender: PAYER, msg_index: index }),
          event("crossvm_response", { message_id: "outer", status: "executed", msg_index: index }),
        ].filter((item) => !(shape.noInner && item.attributes.some((attr) => attr.value === "inner")));
  return {
    tx: {
      body: { messages, extension_options: shape.hybrid === false ? [] : [{ "@type": "/qorechain.pqc.v1.PQCHybridSignature", algorithm_id: 1 }] },
      auth_info: { fee: { amount: [{ denom: "uqor", amount: "390000" }], gas_limit: "2600000" } },
    },
    tx_response: {
      txhash: HASH,
      height: "11100000",
      code,
      codespace: code ? "crossvm" : "",
      raw_log: code ? "failed to execute message; message index: 0: execution reverted" : "",
      gas_used: "1800000",
      gas_wanted: "2600000",
      events,
    },
  };
}

const EXPECT: NativeCallExpect = { outcome: "landed", payer: PAYER, ledger: LEDGER, ledgerAccount: LEDGER_QOR, receipts: RECEIPTS };

describe("readNativeCall", () => {
  it("reads the messages, the two Cross-VM hops and the receipt", () => {
    const facts = readNativeCall(body({ send: "500000" }));
    expect(facts.hash).toBe(HASH);
    expect(facts.hybrid).toBe(true);
    expect(facts.feeUqor).toBe("390000");
    expect(facts.messages.map((message) => message.kind)).toEqual(["send", "crossvm"]);
    expect(facts.requests.map((request) => request.sourceVm).sort()).toEqual(["evm", "native"]);
    expect(facts.records).toEqual([{ contract: RECEIPTS, id: "83", sender: LEDGER_QOR, msgIndex: "1" }]);
  });

  it("decodes the base64 payload", () => {
    expect(base64ToHex(PAYLOAD)).toBe("0xa9059cbb");
  });

  it("refuses something that is not a transaction response", () => {
    expect(() => readNativeCall({})).toThrow(/not a Native transaction/);
  });
});

describe("checkNativeCall", () => {
  it("accepts the payer's hybrid call that wrote one receipt as the ledger", () => {
    const check = checkNativeCall(readNativeCall(body()), EXPECT);
    expect(check.ok).toBe(true);
    expect(check.receiptId).toBe("83");
    expect(check.calldata).toBe("0xa9059cbb");
  });

  it("accepts the bank send and the call in one transaction", () => {
    expect(checkNativeCall(readNativeCall(body({ send: "500000" })), { ...EXPECT, send: { uqor: "500000" } }).ok).toBe(true);
  });

  it("refuses a different bank amount, or a send that was not expected", () => {
    expect(checkNativeCall(readNativeCall(body({ send: "400000" })), { ...EXPECT, send: { uqor: "500000" } }).ok).toBe(false);
    expect(checkNativeCall(readNativeCall(body({ send: "500000" })), EXPECT).ok).toBe(false);
  });

  it("refuses a classical-only transaction", () => {
    const check = checkNativeCall(readNativeCall(body({ hybrid: false })), EXPECT);
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/hybrid/);
  });

  it("refuses a call from another account or into another contract", () => {
    expect(checkNativeCall(readNativeCall(body({ sender: "qor143f0ghn8slqguwez73087dvq8lqnuuukqdu9fl" })), EXPECT).ok).toBe(false);
    expect(checkNativeCall(readNativeCall(body({ target: "0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918" })), EXPECT).ok).toBe(false);
  });

  it("refuses a receipt from another sender, a missing bridge hop, or two receipts", () => {
    expect(checkNativeCall(readNativeCall(body({ recordSender: PAYER })), EXPECT).ok).toBe(false);
    expect(checkNativeCall(readNativeCall(body({ noInner: true })), EXPECT).ok).toBe(false);
    expect(checkNativeCall(readNativeCall(body({ extraRecord: true })), EXPECT).ok).toBe(false);
  });

  it("accepts a rolled-back twin only when the block refused it", () => {
    const failed = readNativeCall(body({ code: 14, send: "500000" }));
    const rolled = checkNativeCall(failed, { ...EXPECT, outcome: "rolled-back", send: { uqor: "500000" } });
    expect(rolled.ok).toBe(true);
    expect(rolled.reason).toMatch(/code 14/);
    expect(checkNativeCall(failed, { ...EXPECT, send: { uqor: "500000" } }).ok).toBe(false);
    expect(checkNativeCall(readNativeCall(body()), { ...EXPECT, outcome: "rolled-back" }).ok).toBe(false);
  });
});
