"use client";

import { useMemo, useState } from "react";
import { CompactRow, ToggleAll, useOpenRows } from "@/components/compact-row";
import { idleStatus, useSectionReport, type SectionStatus } from "@/components/verify-board";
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

  // The overview card counts only finished attempts. "Refused by the contract" is the contract's own revert, decoded.
  const status = useMemo<SectionStatus>(() => {
    const list = Object.values(rows);
    const done = list.filter((row) => row.state === "done" && row.result);
    const runningNow = list.some((row) => row.state === "running");
    if (!runningNow && done.length === 0) return idleStatus(ATTACKS.length);
    const count = (outcome: AttackOutcome) => done.filter((row) => row.result?.outcome === outcome).length;
    const base = {
      total: ATTACKS.length,
      checked: done.length,
      matched: count("held"),
      mismatched: count("unexpected") + count("no-verdict"),
      offline: count("offline"),
    };
    if (runningNow) return { ...base, state: "running", text: `Simulating ${done.length + 1} of ${ATTACKS.length}` };
    if (base.offline > 0) return { ...base, state: "done", text: NETWORK };
    const text = [`${count("held")} refused by the contract`, `${count("unexpected")} unexpected`, `${count("no-verdict")} no verdict`]
      .filter((part, index) => index === 0 || !part.startsWith("0 "))
      .join(" · ");
    return { ...base, state: "done", text: done.length < ATTACKS.length ? `${done.length} of ${ATTACKS.length} run · ${text}` : text };
  }, [rows]);
  useSectionReport("steal", status, runAll);
  const rowsOpen = useOpenRows(ATTACKS.map((attack) => attack.id));

  return (
    <section id="steal" aria-labelledby="steal-heading" className="scroll-mt-20">
      <h2 id="steal-heading" className="max-w-[28ch] text-[26px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[32px]">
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

      <div className="mt-6 flex justify-end">
        <ToggleAll all={rowsOpen.all} onClick={rowsOpen.toggleAll} />
      </div>
      <ol className="mt-2 divide-y divide-line border-t border-b border-line">
        {ATTACKS.map((attack, index) => {
          const row = rows[attack.id];
          const result = row.result;
          const chip = row.state === "done" && result ? CHIP[result.outcome] : CHIP[row.state === "running" ? "running" : "idle"];
          return (
            <CompactRow
              key={attack.id}
              title={`${index + 1}. ${attack.title}`}
              chip={chip}
              meta="eth_call · no tx"
              open={rowsOpen.isOpen(attack.id)}
              onOpenChange={(value) => rowsOpen.set(attack.id, value)}
              attrs={{ "data-attack": attack.id }}
            >
              <p className="max-w-[62ch] text-[15px] leading-[1.6] text-muted">{attack.explain}</p>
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
            </CompactRow>
          );
        })}
      </ol>
    </section>
  );
}
