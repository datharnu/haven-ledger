"use client";

import { useState } from "react";
import { NETWORK } from "@/lib/check";
import { browserRpc } from "@/lib/rpc";
import {
  ATTACKER,
  ATTACKS,
  NOTHING_SENT,
  readLiveState,
  runAttack,
  type AttackId,
  type AttackOutcome,
  type AttackResult,
  type CallOutcome,
  type LiveState,
} from "@/lib/steal";

type Row = { state: "idle" | "running" | "done"; result?: AttackResult };

const CHIP: Record<AttackOutcome | "idle" | "running", { label: string; className: string }> = {
  idle: { label: "Not run", className: "bg-held-soft text-held" },
  running: { label: "Simulating", className: "bg-brand-soft text-brand" },
  held: { label: "Refused by the contract", className: "bg-paid-soft text-paid" },
  unexpected: { label: "Unexpected answer", className: "bg-refused-soft text-refused" },
  "no-verdict": { label: "No verdict", className: "bg-held-soft text-held" },
  offline: { label: NETWORK, className: "bg-held-soft text-held" },
};

const CALL_LABEL: Record<CallOutcome, string> = {
  held: "Reverted as expected",
  control: "Control: succeeded",
  unexpected: "Unexpected",
  "no-verdict": "Not run by the node",
  offline: NETWORK,
};

const BUTTON =
  "inline-flex h-10 items-center rounded-lg bg-raise px-4 text-[14px] text-ink shadow-[inset_0_0_0_1px_var(--color-line)] transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-60";

function idle(): Record<AttackId, Row> {
  return Object.fromEntries(ATTACKS.map((attack) => [attack.id, { state: "idle" }])) as Record<AttackId, Row>;
}

/** Each button runs eth_call against the live ledgers from an address with no key. Nothing is signed or sent. */
export function StealPanel() {
  const [rows, setRows] = useState<Record<AttackId, Row>>(idle);
  const [live, setLive] = useState<{ state: "idle" | "running" | "done"; value?: LiveState }>({ state: "idle" });
  const busy = Object.values(rows).some((row) => row.state === "running") || live.state === "running";

  async function run(id: AttackId) {
    setRows((current) => ({ ...current, [id]: { state: "running" } }));
    const result = await runAttack(id, browserRpc());
    setRows((current) => ({ ...current, [id]: { state: "done", result } }));
  }

  async function runAll() {
    for (const attack of ATTACKS) await run(attack.id);
  }

  async function readLive() {
    setLive({ state: "running" });
    setLive({ state: "done", value: await readLiveState(browserRpc()) });
  }

  return (
    <section id="steal" aria-labelledby="steal-heading" className="mt-20 scroll-mt-20 border-t border-line pt-12">
      <h2 id="steal-heading" className="max-w-[24ch] text-[28px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[36px]">
        Try to steal it. <span className="serif text-muted">Live, from your browser.</span>
      </h2>
      <p className="mt-4 max-w-[62ch] text-[16px] leading-[1.6] text-muted">
        Each button asks the testnet&apos;s public EVM node to simulate an attack on the deployed ledgers with eth_call, from{" "}
        <span className="num text-[14px] break-all text-ink">{ATTACKER}</span>, an address with no key. The page shows the
        revert the contract returns, decoded with its own error names. A call that does not revert is shown as it returned.
        Nothing is signed, nothing is sent, and no value can move. A failure to reach the testnet is not a pass.
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void runAll()}
          disabled={busy}
          className="inline-flex h-11 items-center rounded-lg bg-action px-5 text-[15px] font-medium text-on-action transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
        >
          Run every attempt
        </button>
        <button type="button" onClick={() => void readLive()} disabled={busy} className={BUTTON}>
          Read live ledger state
        </button>
      </div>

      {live.state !== "idle" ? (
        <div className="mt-6 rounded-xl bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line)]" aria-live="polite">
          {live.state === "running" ? (
            <p className="text-[15px] text-muted">Reading the testnet</p>
          ) : live.value?.ok ? (
            <>
              <p className="text-[15px] text-ink">The ledgers these simulations hit, at block {live.value.block}.</p>
              <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                {live.value.ledgers.map((ledger) => (
                  <div key={ledger.address} className="min-w-0">
                    <dt className="text-[12px] text-faint">{ledger.name}</dt>
                    <dd className="num mt-1 text-[13px] break-all text-muted">
                      {ledger.address} · nonce {ledger.nonce} · payoutCount {ledger.payoutCount} · balance {ledger.balance}
                    </dd>
                  </div>
                ))}
              </dl>
            </>
          ) : (
            <p className="text-[15px] text-ink">{live.value?.summary ?? NETWORK}</p>
          )}
        </div>
      ) : null}

      <ol className="mt-8 divide-y divide-line border-t border-line">
        {ATTACKS.map((attack, index) => {
          const row = rows[attack.id];
          const result = row.result;
          const chip = row.state === "done" && result ? CHIP[result.outcome] : CHIP[row.state === "running" ? "running" : "idle"];
          return (
            <li key={attack.id} className="py-5" data-attack={attack.id}>
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="text-[18px] font-medium tracking-[-0.02em] text-ink">
                  {index + 1}. {attack.title}
                </h3>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-[0.04em] uppercase ${chip.className}`}>
                  {chip.label}
                </span>
              </div>
              <p className="mt-2 max-w-[62ch] text-[15px] leading-[1.6] text-muted">{attack.explain}</p>
              <button type="button" onClick={() => void run(attack.id)} disabled={busy} className={`mt-3 ${BUTTON}`}>
                Try it: {attack.title.toLowerCase()}
              </button>
              {row.state === "done" && result ? (
                <div className="mt-4 min-w-0" aria-live="polite">
                  <p className="text-[15px] leading-[1.6] break-words text-ink">{result.summary}</p>
                  {result.notes.length > 0 ? (
                    <ul className="mt-3 grid gap-2">
                      {result.notes.map((note) => (
                        <li key={note} className="num text-[13px] break-all text-muted">
                          {note}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {result.calls.map((call) => (
                    <dl
                      key={call.label}
                      className="mt-4 grid gap-3 rounded-xl bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line)] sm:grid-cols-2"
                    >
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-[12px] text-faint">{CALL_LABEL[call.outcome]}</dt>
                        <dd className="mt-1 text-[15px] text-ink">{call.label}</dd>
                      </div>
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-[12px] text-faint">Function called</dt>
                        <dd className="num mt-1 text-[13px] break-all text-muted">
                          {call.ledger} · {call.call}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[12px] text-faint">From</dt>
                        <dd className="num mt-1 text-[13px] break-all text-muted">{call.from}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[12px] text-faint">Simulated at block</dt>
                        <dd className="num mt-1 text-[13px] break-all text-muted">
                          {call.block} ({call.at})
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[12px] text-faint">Revert selector</dt>
                        <dd className="num mt-1 text-[13px] break-all text-muted">{call.selector ?? "none"}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-[12px] text-faint">Decoded (expected: {call.expected})</dt>
                        <dd className="num mt-1 text-[13px] break-all text-ink">{call.decoded || "none"}</dd>
                      </div>
                      <div className="min-w-0 sm:col-span-2">
                        <dt className="text-[12px] text-faint">What this means</dt>
                        <dd className="mt-1 text-[14px] leading-[1.6] text-muted">{call.detail}</dd>
                      </div>
                    </dl>
                  ))}
                  {result.calls.length > 0 ? <p className="mt-3 text-[13px] text-faint">{NOTHING_SENT}</p> : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
