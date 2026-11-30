import { existsSync, readFileSync } from "node:fs";
import { encodeErrorResult, type Abi, type Hex } from "viem";
import { describe, expect, it } from "vitest";
import { fakeChain, LATEST, SCENES } from "../e2e/fake-chain";
import { CallError, NETWORK, NetworkError, ledgerAbi, qorLedgerAbi, type Rpc } from "./check";
import { ATTACKER, ATTACKS, RECORDED, decodeRevert, readLiveState, runAttack, signatureOf, stateChanging, type AttackId } from "./steal";

type Override = (method: string, params: unknown[]) => unknown;

/** The fake chain behind the same error shapes `browserRpc` throws. */
function rpcOf(override?: Override): Rpc & { calls: { method: string; params: unknown[] }[] } {
  const calls: { method: string; params: unknown[] }[] = [];
  const rpc = (async (method: string, params: unknown[]) => {
    calls.push({ method, params });
    const replaced = override?.(method, params);
    if (replaced !== undefined) {
      if (replaced instanceof Error) throw replaced;
      return replaced;
    }
    const reply = fakeChain(method, params);
    if (reply.error) throw new CallError(reply.error.message, reply.error.data);
    return reply.result;
  }) as Rpc & { calls: { method: string; params: unknown[] }[] };
  rpc.calls = calls;
  return rpc;
}

const isPayOrRefund = (params: unknown[]) => {
  const call = params[0] as { to?: string; data?: string };
  return typeof call.data === "string" && call.data.length > 1000;
};

describe("try to steal it", () => {
  it("reads the Scene 1 hashes the deployments recorded", () => {
    const fusd = JSON.parse(readFileSync(new URL("../../../deployments/scene-1.json", import.meta.url), "utf8")) as {
      transactions: { hash: string; note: string }[];
    };
    const qor = JSON.parse(readFileSync(new URL("../../../deployments/ledger-qor-scene-1.json", import.meta.url), "utf8")) as {
      transactions: { hash: string; note: string }[];
    };
    expect(RECORDED.fusd.hash).toBe(fusd.transactions.find((tx) => tx.note === "pay")?.hash);
    expect(RECORDED.qor.hash).toBe(qor.transactions.find((tx) => tx.note === "pay")?.hash);
  });

  it("decodes reverts with the contract's own error names and arguments", () => {
    expect(decodeRevert("0x37e8456b", ledgerAbi)).toEqual({ name: "SignatureInvalid", text: "SignatureInvalid()" });
    const expired = encodeErrorResult({ abi: ledgerAbi, errorName: "Expired", args: [1795340136n] });
    expect(expired.startsWith("0xf80dbaea")).toBe(true);
    expect(decodeRevert(expired, ledgerAbi)?.text).toBe("Expired(deadline=1795340136)");
    expect(decodeRevert("0xdeadbeef", ledgerAbi)).toBeNull();
  });

  it("lists every state-changing function from the ABI, and none takes an address", () => {
    for (const abi of [ledgerAbi, qorLedgerAbi]) {
      const fns = stateChanging(abi);
      expect(fns.map(signatureOf)).toEqual([
        "pay(uint256 amount, string memo, uint256 deadline, bytes signature)",
        "refund(uint256 amount, string memo, uint256 deadline, bytes signature)",
      ]);
      expect(fns.some((fn) => fn.inputs.some((input) => input.type === "address"))).toBe(false);
    }
  });

  // The page's ABI files are trimmed. The compiler's full ABI must not add a state-changing entry the page does not mention.
  const artifacts = [
    ["HavenLedger", ["function pay", "function refund"]],
    ["HavenLedgerQor", ["function pay", "function refund", "receive"]],
  ] as const;
  for (const [name, entries] of artifacts) {
    const url = new URL(`../../../out/${name}.sol/${name}.json`, import.meta.url);
    it.skipIf(!existsSync(url))(`${name}'s full compiled ABI has no other state-changing entry`, () => {
      const abi = (JSON.parse(readFileSync(url, "utf8")) as { abi: Abi }).abi;
      const found = abi
        .filter((item) => "stateMutability" in item && item.stateMutability !== "view" && item.stateMutability !== "pure" && item.type !== "constructor")
        .map((item) => ("name" in item ? `${item.type} ${item.name}` : item.type))
        .sort();
      expect(found).toEqual([...entries].sort());
    });
  }

  const expected: Record<AttackId, { outcome: string; decoded: string }[]> = {
    forge: [
      { outcome: "held", decoded: "SignatureInvalid()" },
      { outcome: "held", decoded: "SignatureInvalid()" },
    ],
    replay: [
      { outcome: "control", decoded: "No revert. Returns payout id 0." },
      { outcome: "held", decoded: "SignatureInvalid()" },
      { outcome: "held", decoded: `Expired(deadline=${SCENES.fusd.args[2].toString()})` },
    ],
    redirect: [
      { outcome: "control", decoded: "No revert. Returns payout id 0." },
      { outcome: "held", decoded: "SignatureInvalid()" },
      { outcome: "held", decoded: "SignatureInvalid()" },
    ],
    cross: [
      { outcome: "control", decoded: "No revert. Returns payout id 0." },
      { outcome: "held", decoded: "SignatureInvalid()" },
      { outcome: "held", decoded: "SignatureInvalid()" },
    ],
    refund: [
      { outcome: "control", decoded: "No revert. Returns payout id 0." },
      { outcome: "held", decoded: "SignatureInvalid()" },
      { outcome: "held", decoded: "SignatureInvalid()" },
    ],
  };

  for (const attack of ATTACKS) {
    it(`classifies "${attack.title}" from the chain's answers`, async () => {
      const rpc = rpcOf();
      const result = await runAttack(attack.id, rpc);
      expect(result.outcome).toBe("held");
      expect(result.calls.map((call) => ({ outcome: call.outcome, decoded: call.decoded }))).toEqual(expected[attack.id]);
      for (const call of result.calls) {
        expect(call.from).toBe(ATTACKER);
        expect(call.selector === null).toBe(call.outcome === "control");
      }
      // Only reads: every request is a read method, and every simulation goes out from the attacker.
      const methods = new Set(rpc.calls.map((call) => call.method));
      for (const method of methods) {
        expect(["eth_chainId", "eth_getBlockByNumber", "eth_getTransactionByHash", "eth_getTransactionReceipt", "eth_call"]).toContain(method);
      }
      for (const call of rpc.calls.filter((item) => item.method === "eth_call" && isPayOrRefund(item.params))) {
        expect((call.params[0] as { from: string }).from).toBe(ATTACKER);
        expect(call.params[1]).toMatch(/^0x[0-9a-f]+$/);
      }
    });
  }

  it("replays the exact recorded calldata, signature included", async () => {
    const rpc = rpcOf();
    await runAttack("replay", rpc);
    const sims = rpc.calls.filter((item) => item.method === "eth_call" && isPayOrRefund(item.params));
    expect(sims).toHaveLength(3);
    for (const call of sims) expect((call.params[0] as { data: Hex }).data).toBe(SCENES.fusd.input);
    expect(sims.map((call) => BigInt(String(call.params[1])))).toEqual([SCENES.fusd.block - 1n, SCENES.fusd.block, LATEST]);
  });

  it("reports a forged signature that does not revert as unexpected, not as a pass", async () => {
    const rpc = rpcOf((method, params) => (method === "eth_call" && isPayOrRefund(params) ? `0x${"0".repeat(63)}7` : undefined));
    const result = await runAttack("forge", rpc);
    expect(result.outcome).toBe("unexpected");
    expect(result.calls[0]?.outcome).toBe("unexpected");
    expect(result.calls[0]?.decoded).toBe("No revert. Returns 7.");
  });

  it("reports a different revert than expected as unexpected", async () => {
    const data = encodeErrorResult({ abi: ledgerAbi, errorName: "PqPrecompileUnavailable" });
    const rpc = rpcOf((method, params) => (method === "eth_call" && isPayOrRefund(params) ? new CallError("execution reverted", data) : undefined));
    const result = await runAttack("forge", rpc);
    expect(result.outcome).toBe("unexpected");
    expect(result.calls[0]?.decoded).toBe("PqPrecompileUnavailable()");
    expect(result.calls[0]?.selector).toBe(data);
  });

  it("reports a control that reverts as unexpected", async () => {
    const rpc = rpcOf((method, params) =>
      method === "eth_call" && isPayOrRefund(params) ? new CallError("execution reverted", "0x37e8456b") : undefined,
    );
    const result = await runAttack("replay", rpc);
    expect(result.outcome).toBe("unexpected");
    expect(result.calls[0]?.outcome).toBe("unexpected");
  });

  it("says the testnet could not be reached, and never passes, when the RPC fails", async () => {
    for (const attack of ATTACKS) {
      const result = await runAttack(attack.id, rpcOf(() => new NetworkError()));
      expect(result.outcome).toBe("offline");
      expect(result.summary).toBe(NETWORK);
    }
    const midway = await runAttack("forge", rpcOf((method, params) => (method === "eth_call" && isPayOrRefund(params) ? new TypeError("fetch failed") : undefined)));
    expect(midway.outcome).toBe("offline");
    expect(midway.calls.every((call) => call.outcome === "offline")).toBe(true);
  });

  it("gives no verdict when the node refuses to run a historical call", async () => {
    const rpc = rpcOf((method, params) =>
      method === "eth_call" && isPayOrRefund(params) && params[1] !== `0x${LATEST.toString(16)}` ? new CallError("missing trie node") : undefined,
    );
    const result = await runAttack("replay", rpc);
    expect(result.outcome).toBe("no-verdict");
    expect(result.calls[0]?.detail).toContain("missing trie node");
  });

  it("refuses to simulate on another chain", async () => {
    const result = await runAttack("forge", rpcOf((method) => (method === "eth_chainId" ? "0x1" : undefined)));
    expect(result.outcome).toBe("unexpected");
    expect(result.calls).toHaveLength(0);
    expect(result.summary).toContain("9800");
  });

  it("reads the live state of both ledgers at one block", async () => {
    const state = await readLiveState(rpcOf());
    expect(state).toEqual({
      ok: true,
      block: LATEST.toString(),
      ledgers: [
        { name: "fUSD ledger", address: SCENES.fusd.ledger, nonce: "2", payoutCount: "2", balance: "700000 fUSD base units" },
        { name: "QOR ledger", address: SCENES.qor.ledger, nonce: "2", payoutCount: "2", balance: "2000000 uqor (2000000000000000000 wei)" },
      ],
    });
    expect(await readLiveState(rpcOf(() => new NetworkError()))).toEqual({ ok: false, summary: NETWORK });
  });
});
