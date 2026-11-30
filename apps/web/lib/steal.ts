/**
 * "Try to steal it": attacks a judge can run against the live ledgers with `eth_call`.
 * `eth_call` asks a node what a call would do at a given block. It is not a transaction: no key,
 * no signature from this page, no gas, nothing broadcast, nothing that can move value.
 * The recorded signatures are read from the chain (the Scene 1 transactions), not from this bundle.
 * The verdict is whatever the chain returns; a call that does not revert is shown as such.
 */
import {
  decodeErrorResult,
  decodeFunctionData,
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddress,
  toHex,
  type Abi,
  type AbiFunction,
  type Address,
  type Hex,
} from "viem";
import { CallError, CHAIN_ID, NETWORK, NetworkError, ledgerAbi, qorLedgerAbi, type Rpc } from "./check";
import scenes from "./fixtures/scenes.json";
import { qorScenes } from "./qor-scenes";

/** Any address works: the submitter of `pay` or `refund` has no authority. This one holds no key. */
export const ATTACKER: Address = getAddress("0xbad0000000000000000000000000000000000bad");
export const FUSD_LEDGER: Address = getAddress(scenes.ledger);
export const QOR_LEDGER: Address = getAddress(qorScenes.ledger ?? "0x087180B80f356AAFB772b091fa7CE5C03675919b");
export const FUSD_TOKEN: Address = getAddress(scenes.token);
/** `PqAuth.SIG_LEN`. A shorter signature stops at `BadSignatureLength` before the precompile is asked. */
export const SIG_BYTES = 4627;
export const NOTHING_SENT = "Nothing was sent. eth_call only asks a node what the call would do; no key, no transaction.";
const SIGNATURE_INVALID = "SignatureInvalid";

/** The recorded Scene 1 payouts whose signatures the attacks reuse. Only the hash is in this bundle. */
export const RECORDED = {
  fusd: { ledger: FUSD_LEDGER, hash: sceneOneHash(scenes.scenes) },
  qor: { ledger: QOR_LEDGER, hash: sceneOneHash(qorScenes.scenes) },
} as const;

function sceneOneHash(list: { scene: number; hash: string | null }[]): Hex {
  const hash = list.find((scene) => scene.scene === 1)?.hash;
  if (!hash || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("Scene 1 has no recorded hash.");
  return hash as Hex;
}

type Ledger = "fusd" | "qor";
const LEDGERS: Record<Ledger, { name: string; address: Address; abi: Abi }> = {
  fusd: { name: "fUSD ledger", address: FUSD_LEDGER, abi: ledgerAbi },
  qor: { name: "QOR ledger", address: QOR_LEDGER, abi: qorLedgerAbi },
};

export type AttackId = "forge" | "replay" | "redirect" | "cross" | "refund";
type Args = readonly [amount: bigint, memo: string, deadline: bigint, signature: Hex];

type Plan = {
  label: string;
  ledger: Ledger;
  fn: "pay" | "refund";
  args: Args;
  block: bigint;
  /** An error name from the ABI, or "succeeds" for a control the chain should accept. */
  expect: string | "succeeds";
  /** Why this block, in a few words. */
  at: string;
};

/** `held`: the expected revert. `control`: an expected success. `unexpected`: anything else the chain said. */
export type CallOutcome = "held" | "control" | "unexpected" | "no-verdict" | "offline";

export type CallResult = {
  label: string;
  call: string;
  ledger: string;
  to: Address;
  from: Address;
  block: string;
  at: string;
  expected: string;
  outcome: CallOutcome;
  selector: Hex | null;
  revert: Hex | null;
  decoded: string;
  detail: string;
};

export type AttackOutcome = "held" | "unexpected" | "no-verdict" | "offline";

export type AttackResult = {
  id: AttackId;
  outcome: AttackOutcome;
  summary: string;
  notes: string[];
  calls: CallResult[];
};

export type Attack = { id: AttackId; title: string; explain: string };

export const ATTACKS: Attack[] = [
  {
    id: "forge",
    title: "Forge a signature",
    explain:
      "Call pay with 4627 bytes that the payer never signed. Without the payer's ML-DSA-87 private key the bytes are noise, and the chain's PQC verify precompile says no.",
  },
  {
    id: "replay",
    title: "Replay a real signature",
    explain:
      "Resubmit Scene 1's pay exactly as the payer signed it. The signature covers the ledger's nonce, which moved on when Scene 1 was paid, so the same bytes stop verifying. The control shows the same call one block before Scene 1, when it was still valid.",
  },
  {
    id: "redirect",
    title: "Redirect the money to the attacker",
    explain:
      "No function takes a recipient: pay always pays the stored payee and refund the stored payer. The only levers are the amount and the memo, and the payer's signature covers both.",
  },
  {
    id: "cross",
    title: "Replay across ledgers",
    explain:
      "Take a signature from one ledger and submit it to the other. Each signed message names its own ledger's address and action (haven-ledger.pay vs haven-ledger.qor.pay), so it does not verify anywhere else.",
  },
  {
    id: "refund",
    title: "Turn a pay signature into a refund",
    explain:
      "Submit Scene 1's pay signature to refund. The action (pay or refund) and the recipient are inside the signed message, so the ledger rejects it.",
  },
];

type Recorded = { ledger: Ledger; hash: Hex; block: bigint; args: Args };
type Context = { latest: bigint; timestamp: bigint; fusd?: Recorded; qor?: Recorded };

function asHex(value: unknown): Hex | null {
  return typeof value === "string" && /^0x[0-9a-fA-F]*$/.test(value) ? (value as Hex) : null;
}

/** Any failure that is not a revert from the node is "could not reach". It is never a pass. */
async function call(rpc: Rpc, method: string, params: unknown[]): Promise<unknown> {
  try {
    return await rpc(method, params);
  } catch (error) {
    if (error instanceof CallError) throw error;
    throw new NetworkError();
  }
}

async function readHex(rpc: Rpc, method: string, params: unknown[]): Promise<Hex> {
  const value = asHex(await call(rpc, method, params));
  if (!value) throw new NetworkError();
  return value;
}

async function latestBlock(rpc: Rpc): Promise<{ number: bigint; timestamp: bigint }> {
  const chain = await readHex(rpc, "eth_chainId", []);
  if (BigInt(chain) !== CHAIN_ID) throw new Error("This page simulates on chain 9800 only.");
  const block = (await call(rpc, "eth_getBlockByNumber", ["latest", false])) as { number?: unknown; timestamp?: unknown } | null;
  const number = asHex(block?.number);
  const timestamp = asHex(block?.timestamp);
  if (!number || !timestamp) throw new NetworkError();
  return { number: BigInt(number), timestamp: BigInt(timestamp) };
}

/** Reads a recorded Scene 1 transaction and decodes its public calldata, signature included. */
async function recorded(rpc: Rpc, ledger: Ledger): Promise<Recorded> {
  const { hash } = RECORDED[ledger];
  const tx = (await call(rpc, "eth_getTransactionByHash", [hash])) as { to?: unknown; input?: unknown } | null;
  const receipt = (await call(rpc, "eth_getTransactionReceipt", [hash])) as { status?: unknown; blockNumber?: unknown } | null;
  const input = asHex(tx?.input);
  const blockNumber = asHex(receipt?.blockNumber);
  if (!tx || !receipt || !input || !blockNumber || typeof tx.to !== "string" || !isAddress(tx.to)) throw new NetworkError();
  if (getAddress(tx.to) !== LEDGERS[ledger].address) throw new Error(`Scene 1 of the ${LEDGERS[ledger].name} was sent to another contract.`);
  if (receipt.status !== "0x1") throw new Error(`Scene 1 of the ${LEDGERS[ledger].name} did not succeed on chain.`);
  const decoded = decodeFunctionData({ abi: LEDGERS[ledger].abi, data: input });
  if (decoded.functionName !== "pay") throw new Error(`Scene 1 of the ${LEDGERS[ledger].name} is not a pay call.`);
  const [amount, memo, deadline, signature] = decoded.args as unknown as Args;
  return { ledger, hash, block: BigInt(blockNumber), args: [amount, memo, deadline, signature] };
}

function randomSignature(): Hex {
  const bytes = new Uint8Array(SIG_BYTES);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

function short(hex: Hex): string {
  const bytes = (hex.length - 2) / 2;
  return bytes > 24 ? `${hex.slice(0, 14)}…${hex.slice(-10)} (${bytes} bytes)` : hex;
}

export function describeCall(fn: string, args: Args): string {
  const [amount, memo, deadline, signature] = args;
  return `${fn}(amount=${amount.toString()}, memo=${JSON.stringify(memo)}, deadline=${deadline.toString()}, signature=${short(signature)})`;
}

/** `Expired(deadline=1795340136)`, from the contract's own ABI. Null when the ABI has no such error. */
export function decodeRevert(data: Hex, abi: Abi): { name: string; text: string } | null {
  try {
    const decoded = decodeErrorResult({ abi, data });
    const inputs = "inputs" in decoded.abiItem ? decoded.abiItem.inputs : [];
    const args = [...(decoded.args ?? [])];
    const parts = args.map((value, index) => {
      const name = inputs[index]?.name;
      const shown = typeof value === "string" ? JSON.stringify(value) : String(value);
      return name ? `${name}=${shown}` : shown;
    });
    return { name: decoded.errorName, text: `${decoded.errorName}(${parts.join(", ")})` };
  } catch {
    return null;
  }
}

export async function simulate(rpc: Rpc, plan: Plan): Promise<CallResult> {
  const { name, address, abi } = LEDGERS[plan.ledger];
  const data = encodeFunctionData({ abi, functionName: plan.fn, args: plan.args });
  const base = {
    label: plan.label,
    call: describeCall(plan.fn, plan.args),
    ledger: `${name} ${address}`,
    to: address,
    from: ATTACKER,
    block: plan.block.toString(),
    at: plan.at,
    expected: plan.expect === "succeeds" ? "succeeds (control)" : `reverts ${plan.expect}`,
  };
  try {
    const result = asHex(await rpc("eth_call", [{ from: ATTACKER, to: address, data }, toHex(plan.block)]));
    if (result === null) throw new NetworkError();
    let returned: string = result;
    try {
      returned = String(decodeFunctionResult({ abi, functionName: plan.fn, data: result }));
    } catch {
      // Not a uint256: shown raw below.
    }
    if (plan.expect === "succeeds") {
      return {
        ...base,
        outcome: "control",
        selector: null,
        revert: null,
        decoded: `No revert. Returns payout id ${returned}.`,
        detail: "At this block the payer's signature was still fresh, so the chain accepts it. This is the bytes working once, as signed.",
      };
    }
    return {
      ...base,
      outcome: "unexpected",
      selector: null,
      revert: null,
      decoded: `No revert. Returns ${returned}.`,
      detail: "The chain did not refuse this call. It is shown as returned.",
    };
  } catch (error) {
    if (error instanceof CallError) {
      const revert = error.data && error.data.length >= 10 ? error.data : null;
      if (!revert) {
        return {
          ...base,
          outcome: "no-verdict",
          selector: null,
          revert: null,
          decoded: "No revert data.",
          detail: `The testnet did not run this call: ${error.message.slice(0, 200)}. That is not a pass.`,
        };
      }
      const decoded = decodeRevert(revert, abi);
      const selector = revert.slice(0, 10) as Hex;
      const text = decoded?.text ?? `unknown error ${selector}`;
      const held = decoded !== null && plan.expect !== "succeeds" && decoded.name === plan.expect;
      return {
        ...base,
        outcome: held ? "held" : "unexpected",
        selector,
        revert,
        decoded: text,
        detail: held ? reasonFor(decoded.name) : `The chain refused with ${text}, not ${plan.expect === "succeeds" ? "success" : plan.expect}.`,
      };
    }
    return { ...base, outcome: "offline", selector: null, revert: null, decoded: "", detail: NETWORK };
  }
}

function reasonFor(error: string): string {
  if (error === SIGNATURE_INVALID) return "The PQC precompile rejected the signature for the message this ledger rebuilt from the call.";
  if (error === "Expired") return "The signed deadline has passed, so the ledger stops before it even checks the signature.";
  return `The ledger refused with ${error}.`;
}

/** The ABI's functions that can change state. Read from the ABI, not typed by hand. */
export function stateChanging(abi: Abi): AbiFunction[] {
  return abi.filter(
    (item): item is AbiFunction => item.type === "function" && item.stateMutability !== "view" && item.stateMutability !== "pure",
  );
}

export function signatureOf(fn: AbiFunction): string {
  return `${fn.name}(${fn.inputs.map((input) => `${input.type} ${input.name ?? ""}`.trim()).join(", ")})`;
}

function redirectNotes(): string[] {
  const notes: string[] = [];
  for (const key of ["fusd", "qor"] as const) {
    const fns = stateChanging(LEDGERS[key].abi);
    const withAddress = fns.filter((fn) => fn.inputs.some((input) => input.type === "address"));
    notes.push(
      `${LEDGERS[key].name} ABI, every state-changing function: ${fns.map(signatureOf).join("; ")}. ${
        withAddress.length === 0 ? "None takes an address." : `Takes an address: ${withAddress.map((fn) => fn.name).join(", ")}.`
      }`,
    );
  }
  notes.push("HavenLedgerQor also has receive(), which only accepts QOR and sends nothing (src/HavenLedgerQor.sol).");
  return notes;
}

async function readAddress(rpc: Rpc, ledger: Ledger, name: "payer" | "payee", block: bigint): Promise<Address> {
  const { abi, address } = LEDGERS[ledger];
  const data = await readHex(rpc, "eth_call", [{ to: address, data: encodeFunctionData({ abi, functionName: name }) }, toHex(block)]);
  return getAddress(decodeFunctionResult({ abi, functionName: name, data }) as Address);
}

const CONTROL = "the block before Scene 1, when the signature was fresh";

function plans(id: AttackId, ctx: Context): Plan[] {
  const fresh = ctx.timestamp + 3600n;
  const latest = ctx.latest;
  const nowAt = "the latest block";
  const fusd = ctx.fusd;
  const qor = ctx.qor;
  switch (id) {
    case "forge":
      return [
        { label: "fUSD ledger, all-zero signature", ledger: "fusd", fn: "pay", args: [100000n, "steal", fresh, toHex(new Uint8Array(SIG_BYTES))], block: latest, expect: SIGNATURE_INVALID, at: `${nowAt}, deadline one hour ahead` },
        { label: "QOR ledger, random signature", ledger: "qor", fn: "pay", args: [10n ** 18n, "steal", fresh, randomSignature()], block: latest, expect: SIGNATURE_INVALID, at: `${nowAt}, deadline one hour ahead` },
      ];
    case "replay":
      if (!fusd) return [];
      return [
        { label: "Control: Scene 1, before it was paid", ledger: "fusd", fn: "pay", args: fusd.args, block: fusd.block - 1n, expect: "succeeds", at: CONTROL },
        { label: "Replay in the block that paid Scene 1", ledger: "fusd", fn: "pay", args: fusd.args, block: fusd.block, expect: SIGNATURE_INVALID, at: "the block that included Scene 1; the deadline is still in the future here" },
        { label: "Replay today", ledger: "fusd", fn: "pay", args: fusd.args, block: latest, expect: "Expired", at: nowAt },
      ];
    case "redirect":
      if (!fusd || !qor) return [];
      return [
        { label: "Control: Scene 1 as signed", ledger: "fusd", fn: "pay", args: fusd.args, block: fusd.block - 1n, expect: "succeeds", at: CONTROL },
        { label: "Same signature, amount 900000 and memo \"to attacker\"", ledger: "fusd", fn: "pay", args: [900000n, "to attacker", fusd.args[2], fusd.args[3]], block: fusd.block - 1n, expect: SIGNATURE_INVALID, at: CONTROL },
        { label: "QOR: same signature, double the amount", ledger: "qor", fn: "pay", args: [qor.args[0] * 2n, qor.args[1], qor.args[2], qor.args[3]], block: qor.block - 1n, expect: SIGNATURE_INVALID, at: "the block before QOR Scene 1, when the signature was fresh" },
      ];
    case "cross":
      if (!fusd || !qor) return [];
      return [
        { label: "Control: QOR Scene 1 on the QOR ledger", ledger: "qor", fn: "pay", args: qor.args, block: qor.block - 1n, expect: "succeeds", at: "the block before QOR Scene 1, when the signature was fresh" },
        { label: "QOR Scene 1, sent to the fUSD ledger", ledger: "fusd", fn: "pay", args: qor.args, block: qor.block - 1n, expect: SIGNATURE_INVALID, at: "the same block, every argument unchanged" },
        {
          label: "fUSD Scene 1, sent to the QOR ledger",
          ledger: "qor",
          fn: "pay",
          args: [fusd.args[0] * 10n ** 12n, fusd.args[1], fresh, fusd.args[3]],
          block: latest,
          expect: SIGNATURE_INVALID,
          at: `${nowAt}. Weaker: the QOR ledger did not exist while this signature was fresh, so the deadline is refreshed and the amount scaled to whole uqor`,
        },
      ];
    case "refund":
      if (!fusd || !qor) return [];
      return [
        { label: "Control: Scene 1 as pay", ledger: "fusd", fn: "pay", args: fusd.args, block: fusd.block - 1n, expect: "succeeds", at: CONTROL },
        { label: "Scene 1's pay signature, as refund", ledger: "fusd", fn: "refund", args: fusd.args, block: fusd.block - 1n, expect: SIGNATURE_INVALID, at: CONTROL },
        { label: "QOR Scene 1's pay signature, as refund", ledger: "qor", fn: "refund", args: qor.args, block: qor.block - 1n, expect: SIGNATURE_INVALID, at: "the block before QOR Scene 1, when the signature was fresh" },
      ];
  }
}

function summarize(id: AttackId, calls: CallResult[], notes: string[]): AttackResult {
  if (calls.some((item) => item.outcome === "offline")) return { id, outcome: "offline", summary: NETWORK, notes, calls };
  const odd = calls.filter((item) => item.outcome === "unexpected");
  if (odd.length > 0) {
    return { id, outcome: "unexpected", summary: `The chain answered differently than expected in ${odd.length} of ${calls.length} calls. Shown as returned.`, notes, calls };
  }
  if (calls.some((item) => item.outcome === "no-verdict")) {
    return { id, outcome: "no-verdict", summary: "The testnet did not run every call. That is not a pass.", notes, calls };
  }
  const refused = calls.filter((item) => item.outcome === "held").length;
  const controls = calls.filter((item) => item.outcome === "control").length;
  const attempts = refused === 1 ? "The attempt reverted" : `All ${refused} attempts reverted`;
  const control = controls > 0 ? " The control call succeeded, so the refusals are not a dead node or a broken precompile." : "";
  return {
    id,
    outcome: "held",
    summary: `Refused. ${attempts} with the contract's own error.${control}`,
    notes,
    calls,
  };
}

function needs(id: AttackId): Ledger[] {
  if (id === "forge") return [];
  if (id === "replay") return ["fusd"];
  return ["fusd", "qor"];
}

/** Runs one attack against the live chain. Never throws: an unreachable testnet is its own outcome. */
export async function runAttack(id: AttackId, rpc: Rpc): Promise<AttackResult> {
  const notes: string[] = [];
  try {
    const head = await latestBlock(rpc);
    const ctx: Context = { latest: head.number, timestamp: head.timestamp };
    for (const ledger of needs(id)) ctx[ledger] = await recorded(rpc, ledger);
    if (ctx.fusd) notes.push(`Signature read from fUSD Scene 1, ${ctx.fusd.hash}, block ${ctx.fusd.block.toString()}.`);
    if (ctx.qor) notes.push(`Signature read from QOR Scene 1, ${ctx.qor.hash}, block ${ctx.qor.block.toString()}.`);
    if (id === "redirect") {
      notes.unshift(...redirectNotes());
      for (const ledger of ["fusd", "qor"] as const) {
        const [payer, payee] = await Promise.all([readAddress(rpc, ledger, "payer", head.number), readAddress(rpc, ledger, "payee", head.number)]);
        notes.push(`${LEDGERS[ledger].name} at block ${head.number.toString()}: pay always sends to payee() ${payee}; refund always sends to payer() ${payer}.`);
      }
    }
    const calls: CallResult[] = [];
    for (const plan of plans(id, ctx)) calls.push(await simulate(rpc, plan));
    return summarize(id, calls, notes);
  } catch (error) {
    if (error instanceof NetworkError || error instanceof CallError) return { id, outcome: "offline", summary: NETWORK, notes, calls: [] };
    const message = error instanceof Error ? error.message : "The simulation failed.";
    return { id, outcome: "unexpected", summary: message.split("\n")[0]?.slice(0, 280) ?? "The simulation failed.", notes, calls: [] };
  }
}

export type LedgerState = { name: string; address: Address; nonce: string; payoutCount: string; balance: string };
export type LiveState = { ok: true; block: string; ledgers: LedgerState[] } | { ok: false; summary: string };

/** `nonce()` and `payoutCount()` in src/HavenLedger.sol and src/HavenLedgerQor.sol. The page's ABI files omit payoutCount. */
const counterAbi = [
  { type: "function", name: "nonce", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
  { type: "function", name: "payoutCount", stateMutability: "view", inputs: [], outputs: [{ name: "", type: "uint256" }] },
] as const;

const erc20BalanceOf = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "account", type: "address" }],
    outputs: [{ name: "", type: "uint256" }],
  },
] as const;

/** The control: the same ledgers the attacks hit, with real state at the block the reads used. */
export async function readLiveState(rpc: Rpc): Promise<LiveState> {
  try {
    const head = await latestBlock(rpc);
    const block = toHex(head.number);
    const ledgers: LedgerState[] = [];
    for (const key of ["fusd", "qor"] as const) {
      const { address, name } = LEDGERS[key];
      const view = async (functionName: "nonce" | "payoutCount") =>
        String(
          decodeFunctionResult({
            abi: counterAbi,
            functionName,
            data: await readHex(rpc, "eth_call", [{ to: address, data: encodeFunctionData({ abi: counterAbi, functionName }) }, block]),
          }),
        );
      const nonce = await view("nonce");
      const payoutCount = await view("payoutCount");
      let balance: string;
      if (key === "fusd") {
        const data = await readHex(rpc, "eth_call", [{ to: FUSD_TOKEN, data: encodeFunctionData({ abi: erc20BalanceOf, functionName: "balanceOf", args: [address] }) }, block]);
        balance = `${decodeFunctionResult({ abi: erc20BalanceOf, functionName: "balanceOf", data }).toString()} fUSD base units`;
      } else {
        const wei = BigInt(await readHex(rpc, "eth_getBalance", [address, block]));
        balance = `${(wei / 10n ** 12n).toString()} uqor (${wei.toString()} wei)`;
      }
      ledgers.push({ name, address, nonce, payoutCount, balance });
    }
    return { ok: true, block: head.number.toString(), ledgers };
  } catch (error) {
    if (error instanceof NetworkError || error instanceof CallError) return { ok: false, summary: NETWORK };
    return { ok: false, summary: error instanceof Error ? error.message.slice(0, 280) : "The read failed." };
  }
}
