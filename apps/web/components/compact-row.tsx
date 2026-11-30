"use client";

import { useState, type ReactNode } from "react";

export type Chip = { label: string; className: string };

/** `0x915c5f80…e468a3`: enough to recognise a hash in a one-line row. The full hash is in the row's detail. */
export function shortHash(hash: string | null | undefined): string | null {
  if (!hash) return null;
  return hash.length > 18 ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash;
}

export function ChipBadge({ chip }: { chip: Chip }) {
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium tracking-[0.04em] whitespace-nowrap uppercase ${chip.className}`}>
      {chip.label}
    </span>
  );
}

/**
 * One scene, call or attack as a single line (name, outcome, short hash) that opens to the full detail.
 * `open` is controlled so a section can open or close every row at once.
 */
export function CompactRow({
  title,
  subtitle,
  chip,
  meta,
  open,
  onOpenChange,
  children,
  attrs,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  chip: Chip;
  meta?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  attrs?: Record<string, string>;
}) {
  return (
    <li {...attrs}>
      <details open={open} onToggle={(event) => onOpenChange(event.currentTarget.open)} className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 py-3 [&::-webkit-details-marker]:hidden">
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className="size-3 shrink-0 text-faint transition-transform group-open:rotate-90"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
          >
            <path d="M4 2.5 7.5 6 4 9.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="flex min-w-0 flex-1 flex-col gap-x-3 sm:flex-row sm:items-baseline">
            <h3 className="min-w-0 truncate text-[15px] font-medium tracking-[-0.01em] text-ink">
              {title}
              {subtitle ? <span className="font-normal text-muted"> · {subtitle}</span> : null}
            </h3>
            {meta ? <span className="num shrink-0 text-[12px] text-faint">{meta}</span> : null}
          </span>
          <ChipBadge chip={chip} />
        </summary>
        <div className="min-w-0 pb-5 pl-6">{children}</div>
      </details>
    </li>
  );
}

/** Which rows are open, and one button to open or close them all. */
export function useOpenRows<K extends string | number>(keys: K[]) {
  const [open, setOpen] = useState<Set<K>>(() => new Set());
  const all = keys.length > 0 && keys.every((key) => open.has(key));
  return {
    isOpen: (key: K) => open.has(key),
    set: (key: K, value: boolean) =>
      setOpen((current) => {
        if (current.has(key) === value) return current;
        const next = new Set(current);
        if (value) next.add(key);
        else next.delete(key);
        return next;
      }),
    all,
    toggleAll: () => setOpen(all ? new Set() : new Set(keys)),
  };
}

export function ToggleAll({ all, onClick }: { all: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-expanded={all} className="text-[13px] text-muted underline decoration-line underline-offset-4 hover:text-ink">
      {all ? "Hide all details" : "Show all details"}
    </button>
  );
}
