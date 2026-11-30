"use client";

import { useState } from "react";
import { NETWORK } from "@/lib/check";
import { verifyNativeCall, type NativeVerdict } from "@/lib/check-native";
import { hasNativeCalls, nativeCalls } from "@/lib/native-calls";
import { browserBank, browserNative, browserNativeTx, browserRpc } from "@/lib/rpc";

type Row = { scene: number; state: "idle" | "reading" | "done"; verdict?: NativeVerdict };

const CHIP: Record<NativeVerdict["outcome"] | "idle" | "reading", { label: string; className: string }> = {
  idle: { label: "Not checked", className: "bg-held-soft text-held" },
  reading: { label: "Reading the testnet", className: "bg-brand-soft text-brand" },
  landed: { label: "Landed, one transaction", className: "bg-paid-soft text-paid" },
  "rolled-back": { label: "Rolled back whole", className: "bg-refused-soft text-refused" },
  failed: { label: "Does not match", className: "bg-refused-soft text-refused" },
  offline: { label: NETWORK, className: "bg-held-soft text-held" },
};

/** The payer's recorded Native MsgCrossVMCalls into the QOR ledger, re-read from the testnet. Nothing is sent. */
export function NativePanel() {
  const calls = nativeCalls.calls;
  const [rows, setRows] = useState<Row[]>(() => calls.map((call) => ({ scene: call.scene, state: "idle" })));
  const [running, setRunning] = useState(false);

  async function run() {
    if (running) return;
    setRunning(true);
    const rpc = browserRpc();
    setRows(calls.map((call) => ({ scene: call.scene, state: "idle" })));
    for (let index = 0; index < calls.length; index++) {
      const call = calls[index];
      if (!call) continue;
      setRows((current) => current.map((row, i) => (i === index ? { ...row, state: "reading", verdict: undefined } : row)));
      const verdict = await verifyNativeCall(call, nativeCalls, { tx: browserNativeTx, rpc, native: browserNative, bank: browserBank });
      setRows((current) => current.map((row, i) => (i === index ? { ...row, state: "done", verdict } : row)));
    }
    setRunning(false);
  }

  const done = rows.filter((row) => row.state === "done");
  const banner = running
    ? "Reading the testnet"
    : done.length === 0
      ? "No native call has been read yet."
      : done.some((row) => row.verdict?.outcome === "offline")
        ? NETWORK
        : [
            `${done.length} checked.`,
            `${done.filter((row) => row.verdict?.outcome === "landed").length} landed.`,
            `${done.filter((row) => row.verdict?.outcome === "rolled-back").length} rolled back whole.`,
            `${done.filter((row) => row.verdict?.outcome === "failed").length} do not match.`,
          ]
            .filter((part) => !part.startsWith("0 "))
            .join(" ");

  return (
    <section id="native" aria-labelledby="native-heading" className="mt-20 border-t border-line pt-12">
      <h2 id="native-heading" className="max-w-[24ch] text-[28px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[36px]">
        Native to EVM to Native. <span className="serif text-muted">One signed transaction.</span>
      </h2>
      <p className="mt-4 max-w-[62ch] text-[16px] leading-[1.6] text-muted">
        The payer&apos;s own account signs a Native MsgCrossVMCall with its secp256k1 and ML-DSA-87 keys. The chain runs the QOR
        ledger&apos;s pay on the EVM as the payer, and the ledger writes its receipt through the bridge, all in that one
        transaction. No relayer, no EVM window, no EVM transaction, so the Native transaction is the only record: the page reads
        it, its two Cross-VM hops, the payer&apos;s signature, the stored payout, the receipt and the bank balances across its
        block. A failing twin must be refused whole, including a bank send it carried.
      </p>
      {!hasNativeCalls() ? (
        <p className="mt-6 max-w-[62ch] rounded-xl bg-surface p-4 text-[15px] leading-[1.6] text-ink shadow-[inset_0_0_0_1px_var(--color-line)]">
          NOT YET RECORDED. The four native calls are planned (<span className="num text-[13px]">npm run native -- 1..4</span>) and
          will appear here with their Native hashes once broadcast.
        </p>
      ) : (
        <div className="mt-8">
          <button
            type="button"
            onClick={() => void run()}
            disabled={running}
            className="inline-flex h-11 items-center rounded-lg bg-action px-5 text-[15px] font-medium text-on-action transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
          >
            Verify the native calls
          </button>
          <p aria-live="polite" className="mt-4 max-w-[62ch] text-[15px] text-muted">
            {banner}
          </p>
          <ol className="mt-8 divide-y divide-line border-t border-line">
            {calls.map((call, index) => {
              const row = rows[index];
              const chip = row?.state === "done" && row.verdict ? CHIP[row.verdict.outcome] : CHIP[row?.state === "reading" ? "reading" : "idle"];
              const verdict = row?.verdict;
              return (
                <li key={call.scene} className="py-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <h3 className="text-[18px] font-medium tracking-[-0.02em] text-ink">
                      Native call {call.scene}: {call.title}
                    </h3>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-[0.04em] uppercase ${chip.className}`}>{chip.label}</span>
                  </div>
                  <p className="num mt-2 text-[12px] break-all text-faint">{call.hash}</p>
                  <p className="mt-2 max-w-[62ch] text-[14px] text-muted">Recorded: {call.record}</p>
                  {verdict ? (
                    <div className="mt-4 min-w-0">
                      <p className="text-[15px] leading-[1.6] break-words text-ink">{verdict.summary}</p>
                      {verdict.lines.length > 0 ? (
                        <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                          {verdict.lines.map((line) => (
                            <div key={line.label} className={line.detail.length > 42 ? "min-w-0 sm:col-span-2" : "min-w-0"}>
                              <dt className="text-[12px] text-faint">{line.label}</dt>
                              <dd className="num mt-1 text-[13px] break-all text-muted">{line.detail}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </div>
      )}
    </section>
  );
}
