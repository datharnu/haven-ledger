"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NETWORK } from "@/lib/check";

/** The five sections of /verify. Each is also a deep link: /verify#fusd, #qor, #native, #steal, #spoof. */
export type SectionKey = "fusd" | "qor" | "native" | "steal" | "spoof";

/**
 * What a section reports to the overview. `matched` counts checks whose answer is what was recorded (a payout that
 * agreed, a refusal refused for the recorded reason, an attack the contract refused). `offline` is never a pass.
 */
export type SectionStatus = {
  state: "idle" | "running" | "done";
  total: number;
  checked: number;
  matched: number;
  mismatched: number;
  offline: number;
  text: string;
};

export type SectionInfo = {
  key: SectionKey;
  /** The tab and card name. */
  label: string;
  /** What the count counts: "scenes", "calls", "attacks", "example". */
  unit: string;
  total: number;
  proves: string;
  initial?: SectionStatus;
  panel: ReactNode;
};

type Board = {
  report: (key: SectionKey, status: SectionStatus) => void;
  register: (key: SectionKey, run: (() => Promise<void>) | undefined) => void;
};

const BoardContext = createContext<Board | null>(null);

export function idleStatus(total: number, text = "Not checked yet"): SectionStatus {
  return { state: "idle", total, checked: 0, matched: 0, mismatched: 0, offline: 0, text };
}

/**
 * Lets a section's own button and "Verify everything" share one run function, and keeps the overview card in step
 * with the rows the section shows. Outside a board (or in tests) it does nothing.
 */
export function useSectionReport(key: SectionKey, status: SectionStatus, run: (() => Promise<void>) | undefined) {
  const board = useContext(BoardContext);
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  const runs = run !== undefined;
  useEffect(() => {
    if (!board || !runs) return;
    board.register(key, () => latest.current?.() ?? Promise.resolve());
    return () => board.register(key, undefined);
  }, [board, key, runs]);
  const { state, total, checked, matched, mismatched, offline, text } = status;
  useEffect(() => {
    board?.report(key, { state, total, checked, matched, mismatched, offline, text });
  }, [board, key, state, total, checked, matched, mismatched, offline, text]);
}

const TONE = {
  idle: "text-faint",
  running: "text-brand",
  matched: "text-paid",
  mismatched: "text-refused",
  offline: "text-held",
};

const DOT = {
  idle: "bg-line",
  running: "bg-brand",
  matched: "bg-paid",
  mismatched: "bg-refused",
  offline: "bg-held",
};

function toneOf(status: SectionStatus): keyof typeof TONE {
  if (status.state === "running") return "running";
  if (status.state === "idle") return "idle";
  if (status.offline > 0) return "offline";
  if (status.mismatched > 0 || status.matched < status.total) return "mismatched";
  return "matched";
}

/** One line for the whole page. It is a pass only when every check is done, none is offline and all matched. */
export function overallSummary(statuses: SectionStatus[]): { text: string; tone: keyof typeof TONE } | null {
  const total = statuses.reduce((sum, status) => sum + status.total, 0);
  const checked = statuses.reduce((sum, status) => sum + status.checked, 0);
  const matched = statuses.reduce((sum, status) => sum + status.matched, 0);
  const mismatched = statuses.reduce((sum, status) => sum + status.mismatched, 0);
  const offline = statuses.reduce((sum, status) => sum + status.offline, 0);
  if (statuses.some((status) => status.state === "running")) return { text: `Reading the testnet: ${checked} of ${total} checks done.`, tone: "running" };
  if (offline > 0) return { text: `${NETWORK} for ${offline} of ${total} checks. That is not a pass.`, tone: "offline" };
  if (mismatched > 0) return { text: `${mismatched} of ${total} checks do not match what was recorded.`, tone: "mismatched" };
  if (checked === total && matched === total) return { text: `All ${total} checks matched what was recorded or were refused as expected.`, tone: "matched" };
  return null;
}

const PRIMARY =
  "inline-flex h-11 items-center rounded-lg bg-action px-5 text-[15px] font-medium text-on-action transition-opacity hover:opacity-90 active:scale-[0.98] disabled:opacity-60";

const KEYS: SectionKey[] = ["fusd", "qor", "native", "steal", "spoof"];

function keyOfHash(hash: string): SectionKey | null {
  const key = hash.replace(/^#/, "");
  return (KEYS as string[]).includes(key) ? (key as SectionKey) : null;
}

/** The overview (five cards and one "Verify everything" button) above one tab per section. */
export function VerifyBoard({ intro, sections }: { intro: ReactNode; sections: SectionInfo[] }) {
  const [active, setActive] = useState<SectionKey>(sections[0]?.key ?? "fusd");
  const [statuses, setStatuses] = useState<Record<string, SectionStatus>>(() =>
    Object.fromEntries(sections.map((section) => [section.key, section.initial ?? idleStatus(section.total)])),
  );
  const runners = useRef<Partial<Record<SectionKey, () => Promise<void>>>>({});
  const tabsRef = useRef<HTMLDivElement>(null);
  const [everything, setEverything] = useState(false);

  const board = useMemo<Board>(
    () => ({
      report: (key, status) => setStatuses((current) => ({ ...current, [key]: status })),
      register: (key, run) => {
        runners.current[key] = run;
      },
    }),
    [],
  );

  const showTabs = useCallback(() => {
    tabsRef.current?.scrollIntoView({ block: "start" });
  }, []);

  const open = useCallback(
    (key: SectionKey, scroll: boolean) => {
      setActive(key);
      window.history.replaceState(null, "", `#${key}`);
      // From a card, bring the tabs into view. From the (sticky) tab bar, only when the reader is already below its
      // top, so a new tab always starts at its heading rather than somewhere in its middle.
      const below = (tabsRef.current?.getBoundingClientRect().top ?? 0) < 0;
      if (scroll || below) requestAnimationFrame(showTabs);
    },
    [showTabs],
  );

  // A deep link (/verify#steal) opens its tab. The tab was hidden when the page loaded, so the browser could not
  // scroll to it; the tab bar is brought into view instead, with the section right under it.
  useEffect(() => {
    const follow = () => {
      const key = keyOfHash(window.location.hash);
      if (!key || !sections.some((section) => section.key === key)) return;
      setActive(key);
      requestAnimationFrame(showTabs);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [sections, showTabs]);

  const list = sections.map((section) => statuses[section.key] ?? idleStatus(section.total));
  const running = list.some((status) => status.state === "running") || everything;
  const summary = overallSummary(list);
  const total = list.reduce((sum, status) => sum + status.total, 0);

  async function verifyEverything() {
    if (running) return;
    setEverything(true);
    try {
      // Each section runs its own checks, in its own order, with the same function its own button calls.
      await Promise.all(sections.map((section) => runners.current[section.key]?.() ?? Promise.resolve()));
    } finally {
      setEverything(false);
    }
  }

  function onTabKey(event: React.KeyboardEvent, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = sections[(index + step + sections.length) % sections.length];
    if (!next) return;
    open(next.key, false);
    document.getElementById(`tab-${next.key}`)?.focus();
  }

  return (
    <BoardContext.Provider value={board}>
      <section aria-labelledby="overview-heading" className="mt-5">
        <h2 id="overview-heading" className="sr-only">
          Overview
        </h2>
        {intro}
        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={() => void verifyEverything()} disabled={running} className={PRIMARY}>
            Verify everything
          </button>
          <p aria-live="polite" data-testid="overall" className={`min-w-0 flex-1 text-[15px] ${summary ? TONE[summary.tone] : "text-muted"}`}>
            {summary?.text ?? `Not read yet. One click runs all ${total} checks from this browser, usually in under a minute. Nothing is sent.`}
          </p>
        </div>
        <ul className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {sections.map((section) => {
            const status = statuses[section.key] ?? idleStatus(section.total);
            const tone = toneOf(status);
            const current = active === section.key;
            return (
              <li
                key={section.key}
                data-card={section.key}
                className={`flex min-w-0 flex-col rounded-xl bg-surface p-4 ${current ? "shadow-[inset_0_0_0_1px_var(--color-brand)]" : "shadow-[inset_0_0_0_1px_var(--color-line)]"}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-[15px] font-medium tracking-[-0.02em] text-ink">{section.label}</h3>
                  <span className="num shrink-0 text-[12px] text-faint">
                    {section.total} {section.unit}
                  </span>
                </div>
                <p className="mt-1.5 text-[13px] leading-[1.5] text-muted">{section.proves}</p>
                <p data-status className={`mt-3 flex items-start gap-2 text-[13px] leading-[1.45] ${TONE[tone]}`}>
                  <span aria-hidden="true" className={`mt-[5px] size-2 shrink-0 rounded-full ${DOT[tone]}`} />
                  <span className="min-w-0">{status.text}</span>
                </p>
                <button
                  type="button"
                  onClick={() => open(section.key, true)}
                  aria-label={`Open ${section.label}`}
                  className="mt-auto self-start pt-3 text-[13px] text-ink underline decoration-line underline-offset-4 hover:decoration-ink"
                >
                  Open →
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div ref={tabsRef} className="mt-8 scroll-mt-20">
        <div
          role="tablist"
          aria-label="Sections"
          className="sticky top-16 z-10 -mx-5 flex gap-1 overflow-x-auto border-b border-line bg-canvas/90 px-5 backdrop-blur-md [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {sections.map((section, index) => {
            const selected = active === section.key;
            return (
              <button
                key={section.key}
                id={`tab-${section.key}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`panel-${section.key}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => open(section.key, false)}
                onKeyDown={(event) => onTabKey(event, index)}
                className={`-mb-px inline-flex h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-[14px] whitespace-nowrap transition-colors ${
                  selected ? "border-brand text-ink" : "border-transparent text-muted hover:text-ink"
                }`}
              >
                {section.label}
                <span className="num text-[12px] text-faint">{section.total}</span>
              </button>
            );
          })}
        </div>
        {sections.map((section) => (
          <div
            key={section.key}
            id={`panel-${section.key}`}
            role="tabpanel"
            aria-labelledby={`tab-${section.key}`}
            hidden={active !== section.key}
            className="pt-8"
          >
            {section.panel}
          </div>
        ))}
      </div>
    </BoardContext.Provider>
  );
}
