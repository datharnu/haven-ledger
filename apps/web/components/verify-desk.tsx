"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CompactRow, ToggleAll, shortHash, useOpenRows } from "@/components/compact-row";
import { idleStatus, useSectionReport, type SectionStatus } from "@/components/verify-board";
import scenes from "@/lib/fixtures/scenes.json";
import { NETWORK, NO_HASH, verifyQorScene, verifyScene, type Expect, type Outcome, type Rpc, type Verdict } from "@/lib/check";
import { qorScenes } from "@/lib/qor-scenes";
import { browserBank, browserNative, browserRpc } from "@/lib/rpc";

type Asset = "fusd" | "qor";
type SceneInput = { scene: number; title: string; hash: string | null; expect: Expect };

/** The fUSD scenes are the default. The QOR ledger's scenes come from their own fixture and also read the bank lane. */
const SOURCES: Record<Asset, { scenes: SceneInput[]; heading: string; button: string; verify: (scene: SceneInput, rpc: Rpc) => Promise<Verdict> }> = {
  fusd: {
    scenes: scenes.scenes.map((scene) => ({ scene: scene.scene, title: scene.title, hash: scene.hash, expect: scene.expect as Expect })),
    heading: "Scene",
    button: "Verify both lanes",
    verify: (scene, rpc) => verifyScene(scene, rpc, browserNative),
  },
  qor: {
    scenes: qorScenes.scenes.map((scene) => ({ scene: scene.scene, title: scene.title, hash: scene.hash, expect: scene.expect })),
    heading: "QOR scene",
    button: "Verify the QOR ledger",
    verify: (scene, rpc) => verifyQorScene(scene, rpc, browserNative, browserBank),
  },
};

type Row = {
  scene: number;
  hash: string | null;
  state: "idle" | "reading" | "done";
  verdict?: Verdict;
};

const CHIP: Record<Outcome | "idle" | "reading", { label: string; className: string }> = {
  idle: { label: "Not checked", className: "bg-held-soft text-held" },
  reading: { label: "Reading the testnet", className: "bg-brand-soft text-brand" },
  agreed: { label: "Both lanes agree", className: "bg-paid-soft text-paid" },
  refused: { label: "Refused", className: "bg-refused-soft text-refused" },
  failed: { label: "Does not match", className: "bg-refused-soft text-refused" },
  offline: { label: NETWORK, className: "bg-held-soft text-held" },
  "no-hash": { label: "No hash", className: "bg-held-soft text-held" },
};

function chipOf(row: Row) {
  if (row.state === "idle") return CHIP.idle;
  if (row.state === "reading") return CHIP.reading;
  return CHIP[row.verdict?.outcome ?? "failed"];
}

export function VerifyDesk({ autostart, asset = "fusd" }: { autostart: boolean; asset?: Asset }) {
  const source = SOURCES[asset];
  const [rows, setRows] = useState<Row[]>(() => source.scenes.map((scene) => ({ scene: scene.scene, hash: scene.hash, state: "idle" })));
  const [running, setRunning] = useState(false);
  const started = useRef(false);

  async function run() {
    if (running) return;
    setRunning(true);
    const rpc = browserRpc();
    const next = source.scenes.map((scene) => ({ scene: scene.scene, hash: scene.hash, state: "idle" as const }));
    setRows(next);
    for (let index = 0; index < source.scenes.length; index++) {
      const scene = source.scenes[index];
      if (!scene) continue;
      setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, state: "reading", verdict: undefined } : row)));
      const verdict = await source.verify(scene, rpc);
      setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, state: "done", verdict } : row)));
    }
    setRunning(false);
  }

  useEffect(() => {
    if (!autostart || started.current) return;
    started.current = true;
    void run();
    // The first visit from the ledger page starts the check once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autostart]);

  const done = rows.filter((row) => row.state === "done");
  const count = (outcome: Outcome) => done.filter((row) => row.verdict?.outcome === outcome).length;
  const offline = done.filter((row) => row.verdict?.outcome === "offline");
  const reading = rows.findIndex((row) => row.state === "reading");
  const banner = running
    ? reading >= 0
      ? `Checking ${reading + 1} of ${rows.length}`
      : "Reading the testnet"
    : done.length === 0
      ? "Nothing has been read from the testnet yet."
      : offline.length > 0
        ? NETWORK
        : [
            `${done.length} checked.`,
            `${done.filter((row) => row.verdict?.outcome === "agreed").length} agreed on both lanes.`,
            `${done.filter((row) => row.verdict?.outcome === "refused").length} refused.`,
            `${done.filter((row) => row.verdict?.outcome === "no-hash").length} has no hash.`,
            `${done.filter((row) => row.verdict?.outcome === "failed").length} do not match.`,
          ]
            .filter((part) => !part.startsWith("0 "))
            .join(" ");

  // The overview card says the same thing as the banner, in one line.
  const status = useMemo<SectionStatus>(() => {
    if (!running && done.length === 0) return idleStatus(rows.length);
    const matched = count("agreed") + count("refused") + count("no-hash");
    const base = { total: rows.length, checked: done.length, matched, mismatched: count("failed"), offline: offline.length };
    if (running) return { ...base, state: "running", text: reading >= 0 ? `Checking ${reading + 1} of ${rows.length}` : "Reading the testnet" };
    if (offline.length > 0) return { ...base, state: "done", text: NETWORK };
    const text = [
      `${done.length} checked`,
      `${count("agreed")} agreed`,
      `${count("refused")} refused`,
      `${count("no-hash")} no hash`,
      `${count("failed")} do not match`,
    ]
      .filter((part, index) => index === 0 || !part.startsWith("0 "))
      .join(" · ");
    return { ...base, state: "done", text };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, running]);
  useSectionReport(asset, status, run);
  const rowsOpen = useOpenRows(rows.map((row) => row.scene));

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void run()}
          disabled={running}
          className="inline-flex h-11 items-center rounded-lg bg-action px-5 text-[15px] font-medium text-on-action transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-60"
        >
          {source.button}
        </button>
        {offline.length > 0 && !running ? (
          <button
            type="button"
            onClick={() => void run()}
            className="inline-flex h-11 items-center rounded-lg bg-raise px-5 text-[15px] text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
          >
            Retry
          </button>
        ) : null}
      </div>
      <div className="mt-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
        <p aria-live="polite" className="max-w-[62ch] text-[15px] text-muted">
          {banner}
        </p>
        <ToggleAll all={rowsOpen.all} onClick={rowsOpen.toggleAll} />
      </div>
      <ol className="mt-4 divide-y divide-line border-t border-b border-line">
        {rows.map((row) => {
          const chip = chipOf(row);
          const verdict = row.verdict;
          const title = source.scenes.find((scene) => scene.scene === row.scene)?.title;
          return (
            <CompactRow
              key={row.scene}
              title={`${source.heading} ${row.scene}`}
              subtitle={title}
              chip={chip}
              meta={shortHash(row.hash) ?? "no hash"}
              open={rowsOpen.isOpen(row.scene)}
              onOpenChange={(value) => rowsOpen.set(row.scene, value)}
              attrs={{ "data-scene": `${asset}-${row.scene}` }}
            >
              {title ? <p className="max-w-[62ch] text-[14px] text-muted">{title}</p> : null}
              <p className={row.hash ? "num mt-2 text-[12px] break-all text-faint" : "mt-2 max-w-[62ch] text-[15px] text-ink"}>{row.hash ?? NO_HASH}</p>
              {verdict && verdict.outcome !== "no-hash" ? (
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
                  {verdict.heights ? (
                    <dl className="mt-4 grid gap-3 rounded-xl bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line)] sm:grid-cols-2">
                      <div>
                        <dt className="text-[12px] text-faint">Native height</dt>
                        <dd className="num mt-1 text-[15px] text-ink">{verdict.heights.native}</dd>
                      </div>
                      <div>
                        <dt className="text-[12px] text-faint">EVM block</dt>
                        <dd className="num mt-1 text-[15px] text-ink">{verdict.heights.evm}</dd>
                      </div>
                    </dl>
                  ) : null}
                </div>
              ) : null}
            </CompactRow>
          );
        })}
      </ol>
    </div>
  );
}
