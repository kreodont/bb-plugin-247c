import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "../lib/utils.js";

export type DiffView = "unified" | "split";

export const controlStyle = "inline-flex h-6 shrink-0 cursor-pointer items-center justify-center gap-1 rounded px-2 text-xs font-medium text-muted-foreground hover:bg-state-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default disabled:opacity-40";

export function useDiffView() {
  const panel = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [choice, setChoice] = useState<DiffView | null>(null);
  const [wrap, setWrap] = useState(false);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const view: DiffView = choice ?? (width >= 760 ? "split" : "unified");
  return { panel, width, view, setChoice, wrap, setWrap };
}

export function DiffModes({ layout, fullFile, raw }: {
  layout: ReturnType<typeof useDiffView>;
  fullFile?: { active: boolean; change: (active: boolean) => void };
  raw?: boolean;
}) {
  const { view, setChoice, wrap, setWrap } = layout;
  const selected = fullFile?.active || raw ? undefined : view;
  return (
    <div className="ml-auto flex items-center gap-2">
      <label className="flex cursor-pointer items-center gap-1 text-muted-foreground">
        <input type="checkbox" className="accent-foreground" checked={wrap} onChange={(e) => setWrap(e.currentTarget.checked)} />
        Wrap
      </label>
      <div role="group" aria-label="Diff layout" className="flex shrink-0 gap-0.5 rounded-md border border-border p-0.5">
        {(["unified", "split"] as const).map((value) => (
          <button key={value} type="button" aria-pressed={selected === value}
            onClick={() => { fullFile?.change(false); setChoice(value); }}
            className={cn(controlStyle, selected === value && "bg-state-hover text-foreground")}>
            {value === "unified" ? "Unified" : "Split"}
          </button>
        ))}
        {fullFile && <button type="button" aria-pressed={fullFile.active} onClick={() => fullFile.change(true)}
          className={cn(controlStyle, fullFile.active && "bg-state-hover text-foreground")}>
          Full file
        </button>}
      </div>
    </div>
  );
}

export function ChangeCount({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-xs font-medium tabular-nums"
      title={additions + " additions, " + deletions + " deletions"}>
      <span className="text-success">+{additions}</span>
      <span className="text-destructive">−{deletions}</span>
    </span>
  );
}

export function DiffNavigation({ unit, previous, next }: {
  unit: "file" | "change" | "match";
  previous: (() => void) | null;
  next: (() => void) | null;
}) {
  return (
    <div className="inline-flex shrink-0 items-center">
      {[previous, next].map((action, index) => {
        const label = (index === 0 ? "Previous " : "Next ") + unit;
        return (
          <button key={label} type="button" aria-label={label} title={label} disabled={!action}
            onClick={action ?? undefined} className={cn(controlStyle, "w-6 px-0")}>
            <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden fill="none">
              <path d={index === 0 ? "m3 10 5-5 5 5" : "m3 6 5 5 5-5"} stroke="currentColor"
                strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}
