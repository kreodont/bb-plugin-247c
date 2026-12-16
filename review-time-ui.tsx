import { useId, type ReactNode } from "react";
import type { SessionUpdate } from "./contracts.js";
import { formatMinutes, MAX_DAY_MINUTES } from "./day-contracts.js";
import { Input } from "./components/ui/input.js";
import { Button } from "./components/ui/button.js";

// Keep the raw input until acceptance. An empty field while typing is not a zero.
export function reviewTime(update: SessionUpdate | undefined, draft?: string, parts?: string[]) {
  const estimate = update?.extraction.reportedTime, context = update?.reportedTimeContext;
  if (!estimate?.minutes || !context) return;
  const selected = !parts || parts.includes("reportedTime");
  const value = draft ?? String(estimate.minutes);
  const minutes = /^\d+$/.test(value) ? Number(value) : NaN;
  const max = Math.floor(MAX_DAY_MINUTES - (context.beforeMinutes ?? 0));
  const error = selected && (!Number.isSafeInteger(minutes) || minutes > max)
    ? `Enter whole minutes from 0 to ${max}.` : undefined;
  const change = selected && !error && minutes !== estimate.minutes ? { sessionMinutes: minutes } : {};
  return { estimate, context, selected, value, minutes, max, error, change };
}

export function ReviewTimeSection({ time, heading, onChange, disabled, acceptedMinutes }: {
  time: NonNullable<ReturnType<typeof reviewTime>>; heading: ReactNode;
  onChange?: (value: string) => void; disabled: boolean; acceptedMinutes?: number;
}) {
  const id = useId();
  const { context, estimate, selected, value, max, error } = time;
  const minutes = acceptedMinutes ?? time.minutes;
  const before = context.beforeMinutes;
  const after = minutes === 0 ? before : (before ?? 0) + minutes;
  return <section aria-label="Reported time proposal" className="rounded-lg border border-primary/20 bg-primary/5 p-3">
    <h3 className="text-sm font-medium">{heading}</h3>
    {onChange && <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={id} className="text-sm">Minutes to add</label>
      <Input id={id} type="number" inputMode="numeric" min={0} step={1} max={max} value={value}
        className="w-28 bg-background tabular-nums" disabled={disabled || !selected}
        aria-invalid={Boolean(error)} aria-describedby={id + "-preview"} onChange={event => onChange(event.target.value)} />
      <Button type="button" size="sm" variant="outline" disabled={disabled || !selected || minutes === 0}
        onClick={() => onChange("0")}>Set to 0</Button>
      <Button type="button" size="sm" variant="ghost" disabled={disabled || !selected || minutes === estimate.minutes}
        onClick={() => onChange(String(estimate.minutes))}>Use estimate ({formatMinutes(estimate.minutes)})</Button>
    </div>}
    <div id={id + "-preview"} aria-live="polite" className="mt-2 text-sm">
      {error ? <p className="text-destructive">{error}</p>
        : !selected ? <p>Reported time will stay pending.</p>
        : <>
          <p>{context.date}: {formatMinutes(before)} → {formatMinutes(after)}</p>
          {acceptedMinutes !== undefined
            ? <p className="mt-1">Accepted {formatMinutes(acceptedMinutes)} for this session. Original estimate {formatMinutes(estimate.minutes)}.</p>
            : onChange && <p className="mt-1">{minutes === 0 ? "Accept this session without adding time." : `Add ${formatMinutes(minutes)} for this session.`}</p>}
        </>}
    </div>
    {estimate.workSummary && <p className="mt-2 text-sm">{estimate.workSummary}</p>}
    <p className="mt-2 whitespace-pre-wrap text-sm text-muted-foreground">{estimate.reason}</p>
  </section>;
}
