import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { Button, buttonVariants } from "./components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./components/ui/dialog.js";
import { Icon } from "./components/ui/icon.js";
import { Input } from "./components/ui/input.js";
import type { Dossier } from "./contracts.js";
import { localDay, shiftDay } from "./day-contracts.js";
import { usePlanningTimeZone } from "./day-zone.js";
import { cn } from "./lib/utils.js";
import { useUxRpc } from "./ux-app.js";
import { timeUntil, useNow } from "./waiting-age.js";
import { scheduledInstant, wallMinute, type WaitingChange, type WaitingSchedule } from "./waiting-schedule.js";

function formatCheck(schedule: WaitingSchedule, timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone,
    ...(wallMinute(new Date(schedule.dueAt), timeZone).slice(0, 4) !== localDay(new Date(), timeZone).slice(0, 4) ? { year: "numeric" } : {}) }).format(new Date(schedule.dueAt));
}

export function WaitingCheckTime({ schedule }: { schedule: WaitingSchedule }) {
  const zone = usePlanningTimeZone();
  if (schedule.state !== "scheduled") return null;
  const label = Date.parse(schedule.dueAt) <= Date.now() ? "Check queued" : schedule.kind === "monthly" ? "Monthly check" : "Check";
  return <time dateTime={schedule.dueAt} title={zone} className="font-medium text-sky-700 dark:text-sky-300">{label} · {formatCheck(schedule, zone)}</time>;
}

type Props = { task: Dossier["task"]; schedule?: WaitingSchedule; refresh: () => Promise<void>; compact?: boolean; disabled?: boolean };
type Editor = { revision: number; zone: string; schedule?: WaitingSchedule };

export function WaitingScheduleControl({ task, schedule, refresh, compact, disabled }: Props) {
  const zone = usePlanningTimeZone(), now = useNow();
  const [editor, setEditor] = useState<Editor>();
  const [busy, setBusy] = useState(false);
  if (task.status !== "waiting" && !schedule) return null;
  const planned = schedule?.state === "scheduled";
  const issue = schedule?.state === "failed" || schedule?.state === "uncertain";
  const pending = schedule?.state === "opening" || schedule?.state === "sending";
  const label = issue ? "Check needs attention" : pending ? "Starting check…" : planned ? "Edit scheduled check" : "Schedule check";
  // A list has room for the time left. The exact date stays in the hint.
  const left = compact && planned ? timeUntil(schedule.dueAt, zone, now) : null;
  const hint = planned ? `${label} · ${formatCheck(schedule, zone)} (${zone})` : label;
  return <Dialog open={!!editor} onOpenChange={open => { if (!busy) setEditor(open ? { revision: task.revision, zone, schedule } : undefined); }}>
    <DialogTrigger asChild>
      <button type="button" aria-label={left ? `${label}, ${left}` : label} title={hint} disabled={disabled || pending}
        className={cn(buttonVariants({ size: "sm", variant: compact && !issue && !pending ? "ghost" : "outline" }), "shrink-0", compact && !issue && !pending && (left ? "w-28 justify-start gap-1.5 px-2 text-xs font-normal tabular-nums" : "w-8 px-0"),
          issue ? "border-destructive/40 text-destructive" : compact && schedule?.kind !== "custom" ? "text-muted-foreground" : "border-sky-400/40 text-sky-700 hover:bg-sky-400/10 dark:text-sky-300")}>
        <Icon name="Clock" aria-hidden="true" />{left}
        {(!compact || issue || pending) && (planned ? <WaitingCheckTime schedule={schedule} /> : label)}
      </button>
    </DialogTrigger>
    {editor && <ScheduleDialog task={task} editor={editor} busy={busy} setBusy={setBusy} refresh={refresh} close={() => setEditor(undefined)} />}
  </Dialog>;
}

function ScheduleDialog({ task, editor, busy, setBusy, refresh, close }: Pick<Props, "task" | "refresh"> & {
  editor: Editor; busy: boolean; setBusy: (busy: boolean) => void; close: () => void;
}) {
  const { schedule, zone, revision } = editor;
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const planned = schedule?.state === "scheduled";
  const problem = schedule?.state === "failed" || schedule?.state === "uncertain";
  const preset = (days: number) => `${shiftDay(localDay(new Date(), zone), days)}T09:00`;
  const [minute, setMinute] = useState(() => planned ? wallMinute(new Date(schedule.dueAt), zone) : preset(1));
  const [error, setError] = useState("");
  const [date, time] = minute.split("T");
  function choose(value: string) { setMinute(value); setError(""); }
  let validation = "";
  if (!problem) {
    try { scheduledInstant(minute, zone, Date.now()); }
    catch (cause) { validation = cause instanceof Error ? cause.message : String(cause); }
  }
  async function change(value: WaitingChange) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await rpc.call("updateWaitingSchedule", { taskId: task.id, revision, expectedId: schedule?.id ?? null, change: value, requestId: crypto.randomUUID() });
      close();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); await refresh(); }
  }
  return <DialogContent className="max-h-[90dvh] gap-3 overflow-y-auto sm:max-w-md sm:gap-4" hideCloseButton={busy}>
    <div className="space-y-1 pr-6">
      <DialogTitle>{problem ? "Check needs attention" : planned ? "Edit scheduled check" : "Schedule check"}</DialogTitle>
      <DialogDescription className="break-words">{task.title}</DialogDescription>
    </div>
    {problem ? <>
      <p className="text-sm">{schedule.state === "failed" ? "The task is open. The work chat could not start. Check the work account and model, then retry." : "The task is open. Delivery could not be confirmed. Check the chat before starting another follow-up."}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={() => void change({ action: "cancel" })}>Dismiss</Button>
        {schedule.state === "failed" ? <Button disabled={busy} onClick={() => void change({ action: "retry" })}>Retry check</Button>
          : schedule.threadId && <Button disabled={busy} onClick={() => navigate.toThread(schedule.threadId!)}>View chat</Button>}
      </div>
    </> : <form className="space-y-3 sm:space-y-4" onSubmit={event => {
      event.preventDefault();
      if (!validation) void change({ action: "schedule", localTime: minute, timeZone: zone });
    }}>
      <p className="text-sm">247C will reopen the task and ask a worker what’s still missing, using the current chat or a new one.</p>
      {planned && <p className="rounded-lg bg-sky-400/10 px-3 py-2 text-sm"><WaitingCheckTime schedule={schedule} />
        {Date.parse(schedule.dueAt) <= Date.now() && <span className="mt-1 block text-xs">Waiting for the current session to finish or a worker slot to open.</span>}</p>}
      <div className="space-y-2">
        <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
          <label className="min-w-0 space-y-1 text-sm font-medium">Date<Input className="min-w-0" type="date" min={localDay(new Date(), zone)} required value={date} disabled={busy} onChange={event => choose(`${event.target.value}T${time}`)} /></label>
          <label className="min-w-0 space-y-1 text-sm font-medium">Time<Input className="min-w-0" type="time" required value={time} disabled={busy} onChange={event => choose(`${date}T${event.target.value}`)} /></label>
        </div>
        <p className="text-xs text-muted-foreground">Planning time zone · {zone}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" size="sm" className="px-2 sm:px-3" disabled={busy} onClick={() => choose(wallMinute(new Date(Date.now() + 3600000), zone))}>In an hour</Button>
        <Button type="button" variant="outline" size="sm" className="px-2 sm:px-3" disabled={busy} onClick={() => choose(preset(1))}>Tomorrow at 09:00</Button>
        <Button type="button" variant="outline" size="sm" className="px-2 sm:px-3" disabled={busy} onClick={() => choose(preset(7))}>In a week</Button>
      </div>
      {validation && <p role="alert" className="text-sm text-destructive">{validation}</p>}
      <p className="text-xs text-muted-foreground">{planned ? "A new date replaces this check. Canceling skips checks for this waiting period." : "Leaving Waiting cancels this one-time check."}</p>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        {planned ? <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={() => void change({ action: "cancel" })}>Cancel check</Button>
          : <Button type="button" variant="ghost" disabled={busy} onClick={close}>Cancel</Button>}
        <Button type="submit" disabled={busy || !!validation}>{busy ? "Saving…" : planned ? "Save changes" : "Schedule"}</Button>
      </div>
    </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </DialogContent>;
}
