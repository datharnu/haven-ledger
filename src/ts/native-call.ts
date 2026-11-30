/**
 * Reads a Native (Cosmos) transaction that carries a `MsgCrossVMCall` into the QOR ledger, as the
 * REST endpoint `/cosmos/tx/v1beta1/txs/<hash>` returns it, and checks its shape.
 *
 * The path it checks: the payer's own account signs one Native transaction (secp256k1 plus its
 * ML-DSA-87 key); `x/crossvm` runs `HavenLedgerQor.pay` on the EVM as the payer's `0x` address; the
 * ledger calls the bridge `0x…0901`, which writes the receipt into `qday-receipts` as the ledger's
 * own `qor1`. One transaction, two Cross-VM hops: Native → EVM → Native CosmWasm. A Native→EVM call
 * leaves no Ethereum transaction or log behind, so this transaction is the only record of the call.
 *
 * This file has no imports on purpose: `apps/web/lib/native-call.ts` is a byte-for-byte copy, and a
 * test fails if the two differ.
 */

export const CROSSVM_CALL = "/qorechain.crossvm.v1.MsgCrossVMCall";
export const BANK_SEND = "/cosmos.bank.v1beta1.MsgSend";
export const HYBRID_EXTENSION = "/qorechain.pqc.v1.PQCHybridSignature";

export type NativeMessage =
  | {
      kind: "crossvm";
      index: number;
      sender: string;
      sourceVm: string;
      targetVm: string;
      targetContract: string;
      payload: string;
      funds: number;
      async: boolean;
    }
  | { kind: "send"; index: number; from: string; to: string; uqor: string; denoms: number }
  | { kind: "other"; index: number; type: string };

export type CrossVmRequest = { messageId: string; sourceVm: string; targetVm: string; targetContract: string; sender: string; msgIndex: string };

export type NativeCallFacts = {
  hash: string;
  height: string;
  code: number;
  codespace: string;
  rawLog: string;
  gasUsed: string;
  gasWanted: string;
  feeUqor: string;
  hybrid: boolean;
  messages: NativeMessage[];
  requests: CrossVmRequest[];
  executed: string[];
  records: { contract: string; id: string; sender: string; msgIndex: string }[];
};

export type NativeCallExpect = {
  /** "landed": every message ran. "rolled-back": the transaction is in a block with a non-zero code. */
  outcome: "landed" | "rolled-back";
  /** The payer's `qor1`, who signs the transaction. */
  payer: string;
  /** The QOR ledger's `0x` address. */
  ledger: string;
  /** The QOR ledger's own `qor1`, the only sender a receipt may have. */
  ledgerAccount: string;
  /** `qday-receipts`. */
  receipts: string;
  /** A bank send from the payer to the ledger in the same transaction, before the call. */
  send?: { uqor: string };
};

export type NativeCallLine = { label: string; ok: boolean; detail: string };

export type NativeCallCheck = {
  ok: boolean;
  reason: string;
  lines: NativeCallLine[];
  /** The call's EVM calldata, `0x…`. */
  calldata?: string;
  /** The receipt the ledger wrote, for a landed call. */
  receiptId?: string;
};

function text(value: unknown): string {
  return typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** Base64 (the REST encoding of `bytes`) to `0x` hex. */
export function base64ToHex(value: string): string {
  const binary = atob(value);
  let out = "0x";
  for (let i = 0; i < binary.length; i++) out += binary.charCodeAt(i).toString(16).padStart(2, "0");
  return out;
}

function attributes(event: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const item of list(object(event).attributes)) {
    const attr = object(item);
    const key = text(attr.key);
    if (key && !(key in out)) out[key] = text(attr.value);
  }
  return out;
}

/** Reads the fields this file checks from a REST `GetTxResponse`. Throws when it is not one. */
export function readNativeCall(body: unknown): NativeCallFacts {
  const root = object(body);
  const response = object(root.tx_response);
  const tx = object(root.tx);
  const txBody = object(tx.body);
  const hash = text(response.txhash);
  const height = text(response.height);
  if (!/^[0-9A-F]{64}$/.test(hash) || !/^[0-9]+$/.test(height)) throw new Error("This is not a Native transaction response.");
  const messages: NativeMessage[] = list(txBody.messages).map((item, index): NativeMessage => {
    const message = object(item);
    const type = text(message["@type"]);
    if (type === CROSSVM_CALL) {
      return {
        kind: "crossvm",
        index,
        sender: text(message.sender),
        sourceVm: text(message.source_vm),
        targetVm: text(message.target_vm),
        targetContract: text(message.target_contract),
        payload: base64ToHex(text(message.payload)),
        funds: list(message.funds).length,
        async: message.async === true,
      };
    }
    if (type === BANK_SEND) {
      const coins = list(message.amount).map(object);
      const uqor = coins.find((coin) => text(coin.denom) === "uqor");
      return { kind: "send", index, from: text(message.from_address), to: text(message.to_address), uqor: text(uqor?.amount) || "0", denoms: coins.length };
    }
    return { kind: "other", index, type };
  });
  const extensions = list(txBody.extension_options).map((item) => text(object(item)["@type"]));
  const fee = list(object(object(tx.auth_info).fee).amount).map(object).find((coin) => text(coin.denom) === "uqor");
  const requests: CrossVmRequest[] = [];
  const executed: string[] = [];
  const records: NativeCallFacts["records"] = [];
  for (const event of list(response.events)) {
    const type = text(object(event).type);
    const attrs = attributes(event);
    if (type === "crossvm_request") {
      requests.push({
        messageId: attrs.message_id ?? "",
        sourceVm: attrs.source_vm ?? "",
        targetVm: attrs.target_vm ?? "",
        targetContract: attrs.target_contract ?? "",
        sender: attrs.sender ?? "",
        msgIndex: attrs.msg_index ?? "",
      });
    } else if (type === "crossvm_response" && attrs.status === "executed") {
      executed.push(attrs.message_id ?? "");
    } else if (type === "wasm" && attrs.action === "record") {
      records.push({ contract: attrs._contract_address ?? "", id: attrs.id ?? "", sender: attrs.sender ?? "", msgIndex: attrs.msg_index ?? "" });
    }
  }
  return {
    hash,
    height,
    code: typeof response.code === "number" ? response.code : Number(text(response.code) || "0"),
    codespace: text(response.codespace),
    rawLog: text(response.raw_log),
    gasUsed: text(response.gas_used),
    gasWanted: text(response.gas_wanted),
    feeUqor: text(fee?.amount) || "0",
    hybrid: extensions.includes(HYBRID_EXTENSION),
    messages,
    requests,
    executed,
    records,
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * Checks that `facts` is the payer's hybrid-signed call into the ledger (with the bank send when one
 * is expected), and that it landed with exactly one receipt from the ledger, or rolled back whole.
 * Signature, payout and bank checks need the chain and are done by the caller.
 */
export function checkNativeCall(facts: NativeCallFacts, expect: NativeCallExpect): NativeCallCheck {
  const lines: NativeCallLine[] = [];
  const add = (label: string, ok: boolean, detail: string) => {
    lines.push({ label, ok, detail });
    return ok;
  };
  const done = (reason: string, extra: Partial<NativeCallCheck> = {}): NativeCallCheck => ({
    ok: lines.every((line) => line.ok),
    reason: lines.every((line) => line.ok) ? reason : (lines.find((line) => !line.ok)?.detail ?? reason),
    lines,
    ...extra,
  });

  add("Signed", facts.hybrid, facts.hybrid ? "secp256k1 + ML-DSA-87 (PQCHybridSignature extension)" : "No ML-DSA-87 hybrid signature extension.");

  const calls = facts.messages.filter((message) => message.kind === "crossvm");
  const sends = facts.messages.filter((message) => message.kind === "send");
  const others = facts.messages.filter((message) => message.kind === "other");
  const wantMessages = expect.send ? 2 : 1;
  add(
    "Messages",
    calls.length === 1 && sends.length === (expect.send ? 1 : 0) && others.length === 0 && facts.messages.length === wantMessages,
    facts.messages.map((message) => (message.kind === "crossvm" ? "MsgCrossVMCall" : message.kind === "send" ? `MsgSend ${message.uqor} uqor` : message.type)).join(" + ") || "none",
  );
  const call = calls[0];
  if (!call || call.kind !== "crossvm") return done("The transaction has no MsgCrossVMCall.");
  add(
    "Call",
    same(call.sender, expect.payer) && call.targetVm === "evm" && same(call.targetContract, expect.ledger) && call.funds === 0 && !call.async,
    `${call.sender} → evm ${call.targetContract}${call.async ? " (async)" : ""}${call.funds ? ` with ${call.funds} coins` : ""}`,
  );
  if (expect.send) {
    const send = sends[0];
    add(
      "Bank send",
      !!send && send.kind === "send" && same(send.from, expect.payer) && send.to === expect.ledgerAccount && send.uqor === expect.send.uqor && send.denoms === 1 && send.index < call.index,
      send && send.kind === "send" ? `${send.from} → ${send.to} ${send.uqor} uqor (message ${send.index})` : "missing",
    );
  }

  if (expect.outcome === "rolled-back") {
    add("Result", facts.code !== 0, facts.code !== 0 ? `In block ${facts.height} with code ${facts.code}${facts.codespace ? ` (${facts.codespace})` : ""}: nothing it carried was kept.` : "The transaction succeeded.");
    const ours = facts.records.filter((record) => record.sender === expect.ledgerAccount);
    add("Receipt", ours.length === 0, ours.length === 0 ? "No receipt from the ledger." : `Receipt ${ours[0]?.id} from the ledger.`);
    return done(`Rolled back in block ${facts.height}: code ${facts.code}.`, { calldata: call.payload });
  }

  add("Result", facts.code === 0, facts.code === 0 ? `In block ${facts.height}, code 0.` : `Code ${facts.code}${facts.codespace ? ` (${facts.codespace})` : ""}: ${facts.rawLog.slice(0, 200)}`);
  const index = String(call.index);
  const outer = facts.requests.find((request) => request.sourceVm === "native" && request.msgIndex === index);
  add(
    "Native → EVM",
    !!outer && outer.targetVm === "evm" && same(outer.targetContract, expect.ledger) && same(outer.sender, expect.payer) && facts.executed.includes(outer.messageId),
    outer ? `${outer.sender} → ${outer.targetContract} (${facts.executed.includes(outer.messageId) ? "executed" : "not executed"})` : "No native → evm request event.",
  );
  const inner = facts.requests.find((request) => request.sourceVm === "evm" && request.msgIndex === index);
  add(
    "EVM → Native",
    !!inner && inner.targetVm === "cosmwasm" && inner.targetContract === expect.receipts && inner.sender === expect.ledgerAccount && facts.executed.includes(inner.messageId),
    inner ? `${inner.sender} → ${inner.targetContract} (${facts.executed.includes(inner.messageId) ? "executed" : "not executed"})` : "No evm → cosmwasm request event.",
  );
  const records = facts.records.filter((record) => record.contract === expect.receipts);
  const record = records[0];
  add(
    "Receipt",
    records.length === 1 && !!record && record.sender === expect.ledgerAccount && /^[0-9]+$/.test(record.id),
    record ? `Receipt ${record.id} from ${record.sender}` : "No receipt was written.",
  );
  return done(`Landed in block ${facts.height}: receipt ${record?.id ?? "?"}.`, { calldata: call.payload, receiptId: record?.id });
}
