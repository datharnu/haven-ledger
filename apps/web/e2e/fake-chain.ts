/**
 * A stand-in for the public EVM RPC, for the "Try to steal it" tests. It follows the order of checks in
 * `HavenLedger._move` and `PqAuth.authorize` closely enough to give the answers the live testnet gave on
 * 30 November 2026, and nothing here decides what the page shows: the page decodes these replies itself.
 * The recorded Scene 1 calldata comes from `deployments/`, the same bytes the chain holds.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  decodeFunctionData,
  encodeAbiParameters,
  encodeErrorResult,
  encodeFunctionData,
  getAddress,
  toFunctionSelector,
  toHex,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import ledgerAbiJson from "../lib/abi/haven-ledger.json";
import qorLedgerAbiJson from "../lib/abi/haven-ledger-qor.json";

const ledgerAbi = ledgerAbiJson as Abi;
const qorLedgerAbi = qorLedgerAbiJson as Abi;

export const FUSD = getAddress("0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918");
export const QOR = getAddress("0x087180B80f356AAFB772b091fa7CE5C03675919b");
export const TOKEN = getAddress("0x97143B771D34ddb9130b807b135Ae675A5a963CA");
export const PAYER = getAddress("0x4bAb10E94557E5976FDf55cCbe57D269d9Ad5f76");
export const PAYEE = getAddress("0x22607e19d7017bBdCf94Ce7a9B446F89fD62d530");
export const LATEST = 11_022_000n;
export const LATEST_TS = 1_796_030_000n;
const QOR_DEPLOYED = 10_611_000n;
const MAX_TTL = 86_400n;
const SIG_LEN = 4627;

type Args = [bigint, string, bigint, Hex];
/** Vitest and Playwright both run from apps/web. `import.meta` is avoided: Playwright loads this file as CommonJS. */
const DEPLOYMENTS = join(process.cwd(), "..", "..", "deployments");
type Scene = { ledger: Address; hash: Hex; block: bigint; args: Args; input: Hex };

function scene(file: string, ledger: Address, hash: Hex, block: bigint, abi: Abi): Scene {
  const doc = JSON.parse(readFileSync(join(DEPLOYMENTS, file), "utf8")) as {
    call: { amount: string; memo: string; deadline: string; signature: Hex };
  };
  const args: Args = [BigInt(doc.call.amount), doc.call.memo, BigInt(doc.call.deadline), doc.call.signature];
  return { ledger, hash, block, args, input: encodeFunctionData({ abi, functionName: "pay", args }) };
}

export const SCENES = {
  fusd: scene("scene-1.json", FUSD, "0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3", 10_543_960n, ledgerAbi),
  qor: scene("ledger-qor-scene-1.json", QOR, "0xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e", 10_611_180n, qorLedgerAbi),
};

export type Reply = { result?: unknown; error?: { code: number; message: string; data?: Hex } };

function revert(abi: Abi, errorName: string, args: unknown[] = []): Reply {
  return { error: { code: 3, message: "execution reverted", data: encodeErrorResult({ abi, errorName, args }) } };
}

function blockOf(tag: unknown): bigint {
  return tag === "latest" || tag === undefined ? LATEST : BigInt(String(tag));
}

/** The timestamp of a block: each recorded signature was fresh from the block before it was used. */
function timestampOf(block: bigint): bigint {
  for (const item of Object.values(SCENES)) {
    if (block === item.block - 1n || block === item.block) return item.args[2] - 3600n;
  }
  return LATEST_TS;
}

function nonceAt(ledger: Address, block: bigint): bigint {
  const used = ledger === FUSD ? SCENES.fusd.block : SCENES.qor.block;
  return block < used ? 0n : 2n;
}

function uint(value: bigint): Hex {
  return encodeAbiParameters([{ type: "uint256" }], [value]);
}

function simulate(to: Address, data: Hex, block: bigint): Reply {
  const abi = to === FUSD ? ledgerAbi : qorLedgerAbi;
  if (to === QOR && block < QOR_DEPLOYED) return { result: "0x" };
  const selector = data.slice(0, 10);
  // nonce and payoutCount move together: every successful pay or refund adds one payout.
  if (selector === toFunctionSelector("nonce()") || selector === toFunctionSelector("payoutCount()")) return { result: uint(nonceAt(to, block)) };
  if (selector === toFunctionSelector("payer()")) return { result: encodeAbiParameters([{ type: "address" }], [PAYER]) };
  if (selector === toFunctionSelector("payee()")) return { result: encodeAbiParameters([{ type: "address" }], [PAYEE]) };
  const call = decodeFunctionData({ abi, data });
  if (call.functionName !== "pay" && call.functionName !== "refund") return { error: { code: -32000, message: "unknown view" } };
  const [amount, memo, deadline, signature] = call.args as unknown as Args;
  if (amount === 0n) return revert(abi, "ZeroAmount");
  if (to === QOR && amount % 10n ** 12n !== 0n) return revert(abi, "NotWholeUqor", [amount]);
  const ts = timestampOf(block);
  if (deadline < ts) return revert(abi, "Expired", [deadline]);
  if (deadline > ts + MAX_TTL) return revert(abi, "DeadlineTooFar", [deadline, MAX_TTL]);
  if ((signature.length - 2) / 2 !== SIG_LEN) return revert(abi, "BadSignatureLength", [BigInt((signature.length - 2) / 2)]);
  const signed = Object.values(SCENES).find(
    (item) =>
      item.ledger === to &&
      call.functionName === "pay" &&
      item.args[0] === amount &&
      item.args[1] === memo &&
      item.args[2] === deadline &&
      item.args[3].toLowerCase() === signature.toLowerCase(),
  );
  if (!signed || nonceAt(to, block) !== 0n) return revert(abi, "SignatureInvalid");
  return { result: uint(0n) };
}

/** Answers one JSON-RPC request the way the testnet did. */
export function fakeChain(method: string, params: unknown[]): Reply {
  if (method === "eth_chainId") return { result: "0x2648" };
  if (method === "eth_getBlockByNumber") return { result: { number: toHex(LATEST), timestamp: toHex(LATEST_TS) } };
  if (method === "eth_getTransactionByHash" || method === "eth_getTransactionReceipt") {
    const found = Object.values(SCENES).find((item) => item.hash === params[0]);
    if (!found) return { result: null };
    if (method === "eth_getTransactionReceipt") return { result: { status: "0x1", blockNumber: toHex(found.block), logs: [] } };
    return { result: { to: found.ledger, from: PAYEE, input: found.input } };
  }
  if (method === "eth_getBalance") return { result: toHex(2n * 10n ** 18n) };
  if (method === "eth_call") {
    const call = params[0] as { to: string; data: Hex };
    const to = getAddress(call.to);
    const block = blockOf(params[1]);
    if (to === TOKEN) return { result: uint(700_000n) };
    if (to === FUSD || to === QOR) return simulate(to, call.data, block);
  }
  return { error: { code: -32601, message: `${method} is not mocked` } };
}
