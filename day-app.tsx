import { isLiveTask, taskStatusNames } from "./task-status.js";
import { WaitingStatus } from "./waiting-age.js";
import { beginUxAction } from "./ux-client.js";
import { useUxRpc } from "./ux-app.js";
import { usePlanningTimeZone } from "./day-zone.js";
import { sortDayItems } from "./day-sort.js";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useBbNavigate, useRealtime, useRealtimeConnectionState } from "@get-bb/plugin-sdk/app";
import type { TaskCard } from "./contracts.js";
import { dayDateSchema, dayRpcContract, formatMinutes, localDay, parseMinutes, shiftDay, type DayItem, type DayView, type ReportedChange, type TimeReport } from "./day-contracts.js";
import { z } from "zod";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { Icon } from "./components/ui/icon.js";
import { cn } from "./lib/utils.js";
import { useNavigationGuard } from "./navigation.js";
import { taskDayPath, withThread } from "./desk-routes.js";

function useDaySnapshot<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<string | null>(null);
  const sequence = useRef(0), mounted = useRef(true), connection = useRealtimeConnectionState();
  const refresh = useCallback(async () => {
    const seq = ++sequence.current;
    try { const next = await read(); if (mounted.current && seq === sequence.current) { setData(next); setError(null); } }
    catch (e) { if (mounted.current && seq === sequence.current) setError(e instanceof Error ? e.message : String(e)); }
  }, [read]);
  useRealtime("desk-changed", refresh);
  useEffect(() => { mounted.current = true; void refresh(); const timer = setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, 10000); return () => { mounted.current = false; sequence.current++; clearInterval(timer); }; }, [refresh, connection]);
  return { data, error, refresh };
}
function ErrorText({ error }: { error: string | null }) { return error ? <p role="alert" className="whitespace-pre-wrap break-words rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p> : null; }
const shortDate = (date: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
const eventTime = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(at));
const inputTime = (minutes: number | null) => minutes === null ? "" : formatMinutes(minutes);
type ViewItem = DayView["items"][number];
function summaryDraft(item: DayItem): string {
  return item.reportedWorkSummary ?? (item.calendar && item.reportedMinutes !== null
    ? item.reportedMinutes === 0 ? "No meeting time reported." : `Meeting: ${item.title}.` : "");
}
type Patch = Omit<z.input<typeof dayRpcContract.dayEdit.input>, "id" | "revision" | "requestId">;
type Flush = () => Promise<boolean>;

function DayPlannerControl({ date, beforeStart, refreshDay }: { date: string; beforeStart: Flush; refreshDay: () => Promise<void> }) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc();
  const read = useCallback(() => rpc.call("dayPlannerState", {}), [rpc]);
  const { data, error, refresh } = useDaySnapshot(read);
  const [busy, setBusy] = useState(false), [mutationError, setMutationError] = useState<string | null>(null);
  const flight = useRef(false), request = useRef<{ date: string; id: string } | null>(null);
  const [launched, setLaunched] = useState<z.output<typeof dayRpcContract.dayPlannerStart.output> | null>(null);
  const run = launched && (!data?.run || launched.startedAt > data.run.startedAt) ? launched : data?.run;
  const running = run?.status === "running";
  useEffect(() => { if (run && run.status !== "running") void refreshDay(); }, [run?.id, run?.status, refreshDay]);
  async function start() {
    if (flight.current || running) return;
    flight.current = true; setBusy(true); setMutationError(null);
    try {
      if (!await beforeStart()) return;
      if (request.current?.date !== date) request.current = { date, id: crypto.randomUUID() };
      const result = await rpc.call("dayPlannerStart", { date, requestId: request.current.id });
      setLaunched(result); request.current = null;
      await refresh();
    } catch (e) { setMutationError(e instanceof Error ? e.message : String(e)); }
    finally { flight.current = false; setBusy(false); }
  }
  if (!data?.configured && !error) return null;
  const at = (time: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(time));
  return <section aria-label="Day planning" className="rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-medium">Day planning</h2><p className="mt-1 text-xs text-muted-foreground">{data?.name ?? "Day planner"}{data?.scheduled && data.nextRunAt ? ` · next ${at(data.nextRunAt)}` : data?.configured ? " · schedule paused" : ""}</p></div><Button disabled={busy || running || !!error || !data?.configured || date !== data.today} onClick={() => void start()}><Icon name="Zap" />{busy ? "Starting…" : running ? "Creating plan…" : "Create day plan"}</Button></div>
    {date !== data?.today && data && <p className="mt-2 text-xs text-muted-foreground">Open Today to create a day plan.</p>}
    {run && <p role="status" className="mt-2 text-xs text-muted-foreground">{running ? "Creating today's plan. Saved tasks will appear here automatically." : run.message ? run.message : run.status === "succeeded" ? `Day planning finished · ${at(run.finishedAt ?? run.startedAt)}` : run.status === "skipped" ? `Run skipped${run.skipReason ? `: ${run.skipReason}` : "."}` : `Day planning failed · ${at(run.finishedAt ?? run.startedAt)}`}</p>}
    <ErrorText error={mutationError ?? error ?? (run?.status === "failed" ? run.error : null)} />
  </section>;
}

export function CalendarStatus({ date }: { date?: string }) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc();
  const read = useCallback(() => rpc.call("calendarState", {}), [rpc]);
  const { data, error, refresh } = useDaySnapshot(read);
  const [busy, setBusy] = useState(false), [mutationError, setMutationError] = useState<string | null>(null);
  async function sync() {
    if (busy) return; setBusy(true); setMutationError(null);
    try { await rpc.call("calendarSync", date === undefined ? {} : { date }); await refresh(); }
    catch (e) { setMutationError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <section aria-label="Work calendar" className="rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-medium">Work calendar</h2><p className="mt-1 text-xs text-muted-foreground">{data?.status === "running" ? "Loading meetings…" : data?.status === "complete" ? `Meetings: ${data.events} · checked ${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(new Date(data.completedAt!))}` : "Calendar from 247C settings"}{data?.from && data.through ? ` · ${shortDate(data.from)} — ${shortDate(data.through)}` : ""}</p></div><Button variant="outline" size="sm" disabled={busy || data?.status === "running"} onClick={() => void sync()}>Check calendar</Button></div>
    <p className="mt-2 text-xs text-muted-foreground">Meetings also update when checking work sources. Manual time edits are preserved.</p>
    <ErrorText error={mutationError ?? error ?? (data?.status === "error" ? data.message : null)} />
    {data?.status === "idle" && data.message && <p className="mt-2 text-xs text-muted-foreground">{data.message}</p>}
  </section>;
}

// The changes behind the current reported value: the latest replacement plus accepted
// session estimates added after it (mirrors reportedComposition on the server).
function composition(changes: ReportedChange[]) {
  const result: ReportedChange[] = [];
  for (const change of [...changes].reverse()) { result.unshift(change); if (change.source !== "session_review" || change.from === null) break; }
  return result;
}
function ReportedOrigin({ changes, timeZone }: { changes: ReportedChange[]; timeZone: string }) {
  const navigate = useBbNavigate();
  // Manual panel entries and calendar time are self-explanatory; name everything else.
  const shown = composition(changes).filter(c => c.source !== "panel" && c.source !== "calendar");
  if (!shown.length) return null;
  return <div className="mt-2 space-y-1 text-xs text-muted-foreground">{shown.map((c, i) => <div key={`${c.at}-${i}`} className="flex flex-wrap items-baseline gap-x-2">
    <span className="tabular-nums text-foreground">{c.from === null || c.source !== "session_review" ? formatMinutes(c.to) : `+${formatMinutes((c.to ?? 0) - c.from)}`}</span>
    <span>{c.label} · {new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeStyle: "short", timeZone }).format(new Date(c.at))}</span>
    {c.threadId && <Button size="sm" variant="ghost" className="h-6 px-2" onClick={() => navigate.toThread(c.threadId!)}>Open chat</Button>}
    {c.reason && <p className="basis-full whitespace-pre-wrap break-words">{c.reason}</p>}
  </div>)}</div>;
}

function ItemHistory({ id }: { id: string }) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc();
  const [offset, setOffset] = useState(0);
  const read = useCallback(() => rpc.call("dayHistory", { id, offset }), [rpc, id, offset]);
  const { data, error } = useDaySnapshot(read);
  return <div className="space-y-3"><ErrorText error={error} />{data?.items.map(event => <div key={event.sequence} className="rounded-lg bg-muted/40 p-3 text-xs"><div className="flex flex-wrap justify-between gap-2 text-muted-foreground"><span>{new Intl.DateTimeFormat("en-GB", { dateStyle: "short", timeStyle: "short", timeZone }).format(new Date(event.at))}</span><span>{event.actor.startsWith("agent-time:") ? "Agent time / estimate" : event.actor.startsWith("calendar:") ? "Calendar" : event.actor.startsWith("bb-thread:") ? "From conversation" : event.actor.startsWith("human:session-time:") ? "Accepted session estimate" : "Manual"}</span></div><p className="mt-2">Planned: {formatMinutes(event.before?.plannedMinutes ?? null)} → {formatMinutes(event.after.plannedMinutes)} · Actual: {formatMinutes(event.before?.actualMinutes ?? null)} → {formatMinutes(event.after.actualMinutes)} · Reported: {formatMinutes(event.before?.reportedMinutes ?? null)} → {formatMinutes(event.after.reportedMinutes)}</p>{event.after.reportedMode === "estimate" && <p className="mt-1">Estimate: {event.after.reportedEstimate?.reason}</p>}{event.before?.date !== event.after.date && <p className="mt-1">Date: {event.before?.date ?? "—"} → {event.after.date}</p>}{event.after.carriedTo && <p className="mt-1">Continuation: {event.after.carriedTo}</p>}{event.before?.step !== event.after.step && event.after.step && <p className="mt-1 whitespace-pre-wrap">{event.after.step}</p>}{event.before?.removed !== event.after.removed && event.after.removed && <p className="mt-1">Removed from the day; saved reported time is excluded from totals.</p>}</div>)}{data && (offset > 0 || data.nextOffset !== null) && <div className="flex gap-2"><Button size="sm" variant="ghost" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Newer</Button><Button size="sm" variant="ghost" disabled={data.nextOffset === null} onClick={() => setOffset(data.nextOffset!)}>Older</Button></div>}</div>;
}

function DayRow({ item, refresh, register, openTask, openDay, openChat, hasActiveChat, chatBusy, focused = false, hidden = false }: {
  item: ViewItem; refresh: () => Promise<void>; register: (id: string, flush: Flush | null) => void;
  openTask: (id: string) => Promise<void>; openDay: (date: string) => Promise<void>; focused?: boolean; hidden?: boolean;
  openChat: (id: string, existing: boolean) => Promise<void>; hasActiveChat: boolean; chatBusy: boolean;
}) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc();
  const [draft, setDraft] = useState({ planned: inputTime(item.plannedMinutes), reported: inputTime(item.reportedMinutes), step: item.step, reportedDate: item.reportedDate, reportedWorkSummary: summaryDraft(item) });
  const [fields, setFields] = useState<Set<keyof typeof draft>>(new Set());
  const [baseRevision, setBaseRevision] = useState(item.revision), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState(false), [history, setHistory] = useState(false), [carryDate, setCarryDate] = useState(shiftDay(item.date, 1));
  const flight = useRef<Promise<boolean> | null>(null), retry = useRef<{ key: string; id: string } | null>(null);
  const row = useRef<HTMLElement>(null), reportedInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focused) { row.current?.scrollIntoView?.({ block: "center" }); reportedInput.current?.focus({ preventScroll: true }); reportedInput.current?.select(); }
  }, [focused, item.id]);
  const dirty = fields.size > 0;
  const pending = useRef({ draft, fields, revision: baseRevision });
  const focusedField = useRef<keyof typeof draft | null>(null);
  const [saved, setSaved] = useState(false);
  useLayoutEffect(() => {
    if (!pending.current.fields.size && !flight.current && item.revision >= pending.current.revision) {
      const next = { planned: inputTime(item.plannedMinutes), reported: inputTime(item.reportedMinutes), step: item.step, reportedDate: item.reportedDate, reportedWorkSummary: summaryDraft(item) };
      if (focusedField.current && item.revision === pending.current.revision) next[focusedField.current] = pending.current.draft[focusedField.current];
      pending.current = { draft: next, fields: new Set(), revision: item.revision };
      setDraft(next); setBaseRevision(item.revision);
    }
  }, [item.revision, item.plannedMinutes, item.reportedMinutes, item.step, item.reportedDate, item.reportedWorkSummary, dirty, busy]);
  function edit(field: keyof typeof draft, value: string) {
    const current = pending.current;
    const revision = !current.fields.size && !flight.current ? item.revision : current.revision;
    pending.current = { draft: { ...current.draft, [field]: value }, fields: new Set([...current.fields, field]), revision };
    setDraft(pending.current.draft); setFields(pending.current.fields); setBaseRevision(revision); setError(null); setSaved(false);
  }
  function discard() {
    pending.current.fields = new Set(); retry.current = null;
    setFields(new Set()); setError(null); setSaved(false);
  }
  function save(extra: Patch = {}, overwrite = false): Promise<boolean> {
    if (flight.current) {
      const active = flight.current;
      return Object.keys(extra).length || overwrite ? active.then(ok => ok || overwrite ? save(extra, overwrite) : false) : active;
    }
    if (!pending.current.fields.size && Object.keys(extra).length === 0) return Promise.resolve(true);
    // Defer execution so even a synchronous validation failure clears flight.
    flight.current = Promise.resolve().then(async () => {
      setBusy(true); setError(null);
      try {
        do {
          const snapshot = pending.current;
          const patch: Patch = {};
          if (!extra.restoreAuto) {
            if (snapshot.fields.has("planned")) patch.plannedMinutes = parseMinutes(snapshot.draft.planned);
            if (snapshot.fields.has("reported")) patch.reportedMinutes = parseMinutes(snapshot.draft.reported);
            if (snapshot.fields.has("reportedWorkSummary")) patch.reportedWorkSummary = snapshot.draft.reportedWorkSummary.trim();
            if (snapshot.fields.has("step")) patch.step = snapshot.draft.step;
            if (snapshot.fields.has("reportedDate")) patch.reportedDate = dayDateSchema.parse(snapshot.draft.reportedDate);
          }
          const body = { id: item.id, revision: overwrite ? item.revision : snapshot.revision, ...patch, ...extra };
          const key = JSON.stringify(body);
          if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
          const result = await rpc.call("dayEdit", { ...body, requestId: retry.current.id });
          const current = pending.current;
          const remaining = new Set([...current.fields].filter(field => !snapshot.fields.has(field) || current.draft[field] !== snapshot.draft[field]));
          const next = { planned: inputTime(result.plannedMinutes), reported: inputTime(result.reportedMinutes), step: result.step, reportedDate: result.reportedDate, reportedWorkSummary: summaryDraft(result) };
          for (const field of remaining) next[field] = current.draft[field];
          if (focusedField.current) next[focusedField.current] = current.draft[focusedField.current];
          pending.current = { draft: next, fields: remaining, revision: result.revision };
          setFields(remaining); setBaseRevision(result.revision); setDraft(next); retry.current = null;
          extra = {}; overwrite = false;
          await refresh();
          // Include edits typed during the request before navigation can proceed.
        } while (pending.current.fields.size);
        setSaved(true); return true;
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); await refresh(); return false; }
      finally { flight.current = null; setBusy(false); }
    });
    return flight.current;
  }
  const saveLatest = useRef(save);
  useLayoutEffect(() => { saveLatest.current = save; });
  useEffect(() => {
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => void saveLatest.current(), 600);
    return () => clearTimeout(timer);
  }, [draft, dirty, busy, error]);
  useEffect(() => { register(item.id, () => saveLatest.current()); return () => register(item.id, null); }, [item.id, register]);
  async function carry() {
    if (dirty && !await save()) return;
    setBusy(true); setError(null);
    try {
      const current = await rpc.call("day", { date: item.date });
      const latest = current.items.find(i => i.id === item.id)!;
      await rpc.call("dayCarry", { id: item.id, revision: latest.revision, date: dayDateSchema.parse(carryDate), requestId: crypto.randomUUID() }); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const inactive = item.removed || item.calendar && item.calendar.status !== "confirmed";
  const summary = draft.reportedWorkSummary.trim();
  const origin = item.calendar ? item.reportedMode === "calendar" ? item.reportedMinutes === null ? "after the meeting" : null : null
    : item.reportedMode === "estimate" && item.reportedMinutes !== null ? "estimate" : item.reportedMinutes === null && !item.reportedLocked && (item.actualMinutes ?? 0) > 0 ? "awaiting AI estimate" : null;
  const text = <K extends keyof typeof draft>(field: K) => ({ value: draft[field], onFocus: () => { focusedField.current = field; }, onBlur: () => { focusedField.current = null; if (!error) void save(); } });
  const enter = (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); void save(); } };
  return <article ref={row} hidden={hidden && !dirty && !busy && !error} aria-label={`Day entry: ${item.title}`} className={cn("px-4 py-3", focused && "bg-primary/5", inactive && "bg-muted/20")}>
    <div className="flex items-start gap-3">
      <span className="flex h-8 w-4 shrink-0 items-center justify-center">{item.kind === "meeting" ? <Icon name="Calendar" aria-label="Calendar meeting" className="size-4 text-muted-foreground" /> : hasActiveChat ? <Icon name="MessageSquare" aria-label="Chat open" className="size-4 text-muted-foreground" /> : null}</span>
      <div className="min-w-0 flex-1 pt-1.5">
        {item.taskId ? <button type="button" className={cn("line-clamp-2 break-words text-left text-sm font-medium leading-5 hover:underline", inactive && "text-muted-foreground")} onClick={() => void openTask(item.taskId!)}>{item.title}</button> : item.calendar?.url ? <a href={item.calendar.url} target="_blank" rel="noreferrer" className="block break-words text-sm font-medium leading-5 hover:underline">{item.title}</a> : <h3 className="break-words text-sm font-medium leading-5">{item.title}</h3>}
        <div className="mt-0.5 space-y-0.5 text-xs leading-5 text-muted-foreground">
          {item.calendar && <p>{item.reportOnly && `${shortDate(item.date)}, `}{eventTime(item.calendar.startAt, timeZone)}–{eventTime(item.calendar.endAt, timeZone)}{item.calendar.status === "cancelled" ? " · canceled" : item.calendar.status === "declined" ? " · invitation declined" : item.calendar.status === "excluded" ? " · excluded from meeting time" : ""}</p>}
          {!details && summary && !item.calendar && <p className="line-clamp-2">{summary}</p>}
          {!details && !summary && item.step && <p className="line-clamp-2">{item.step}</p>}
          {details && item.taskStatus === "waiting" && <p><WaitingStatus since={item.waitingSince} /></p>}
          {item.carriedTo && <button type="button" className="hover:underline" onClick={() => void openDay(item.carriedTo!)}>Continues on {shortDate(item.carriedTo)}</button>}
          {item.removed && <p>Removed from the day. Its saved time is excluded from totals.</p>}
          {item.reportedMode === "estimate" && item.reportedMinutes !== null && <div className="flex flex-wrap items-center gap-2"><p className="min-w-48 flex-1">{item.reportedEstimate?.reason}</p><Button size="sm" variant="outline" disabled={busy || dirty} onClick={() => void save({ reportedMinutes: item.reportedMinutes })}>Confirm reported</Button></div>}
        </div>
      </div>
      <div className="shrink-0 text-right"><Input data-c247-ux-action="reported-edit" ref={reportedInput} aria-label={`Reported: ${item.title}`} className="h-8 w-20 bg-background text-right tabular-nums" placeholder="—" {...text("reported")} onChange={e => edit("reported", e.target.value)} onKeyDown={enter} />{origin && <span className="mt-1 block text-xs text-muted-foreground">{origin}</span>}</div>
      <Button size="sm" variant="ghost" className="w-8 px-0" aria-label="Details" aria-description={item.title} aria-expanded={details} onClick={() => setDetails(!details)}><Icon name={details ? "ChevronDown" : "ChevronRight"} aria-hidden="true" /></Button>
    </div>
    {(dirty || busy || saved || item.removed) && <div className="mt-2 flex flex-wrap items-center justify-end gap-2">{(dirty || busy || saved) && <span role="status" className="text-xs text-muted-foreground">{busy ? "Saving…" : error ? "Not saved" : dirty ? "Waiting to save…" : "Saved"}</span>}{dirty && error && <><Button size="sm" variant="ghost" disabled={busy} onClick={discard}>Discard edit</Button><Button size="sm" disabled={busy} onClick={() => void save()}>Retry save</Button></>}{item.removed && <Button size="sm" variant="outline" disabled={busy && !flight.current} onClick={() => void save({ removed: false })}>Restore to day</Button>}</div>}
    <ErrorText error={error} />
    {dirty && error && item.revision !== baseRevision && <div className="mt-2 rounded-lg bg-muted/40 p-3 text-xs"><p>Currently saved: planned {formatMinutes(item.plannedMinutes)}, reported {formatMinutes(item.reportedMinutes)}.</p><Button className="mt-2" size="sm" variant="outline" onClick={() => void save({}, true)}>Apply my edit</Button></div>}
    {details && <div className="mt-3 space-y-4 border-t border-border pl-7 pt-3">
      <label className="block text-xs text-muted-foreground">Work summary<textarea aria-label={`Work summary: ${item.title}`} maxLength={2000} rows={2} className="mt-1 w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground" placeholder="Briefly describe the work done, in English." {...text("reportedWorkSummary")} onChange={e => edit("reportedWorkSummary", e.target.value)} /></label>
      {item.reportedMinutes !== null && item.reportedMode !== "estimate" && <ReportedOrigin changes={item.reportedChanges} timeZone={timeZone} />}
      <div className="flex flex-wrap items-end gap-4">
        <label className="text-xs text-muted-foreground">Planned<Input aria-label={`Planned: ${item.title}`} className="mt-1 h-8 w-24 bg-background text-right tabular-nums text-foreground" placeholder="—" {...text("planned")} onChange={e => edit("planned", e.target.value)} onKeyDown={enter} /></label>
        <p className="text-xs text-muted-foreground">{item.kind === "meeting" ? "Meeting time" : "Agent time"}<output aria-label={`Actual: ${item.title}`} className="mt-1 flex h-8 items-center text-sm tabular-nums text-foreground">{formatMinutes(item.actualMinutes)}</output></p>
        {item.calendar && <label className="text-xs text-muted-foreground">Reported date<Input type="date" className="mt-1 h-8 w-40 bg-background text-foreground" aria-label={`Reported date: ${item.title}`} {...text("reportedDate")} onChange={e => edit("reportedDate", e.target.value)} /></label>}
      </div>
      <label className="block text-xs text-muted-foreground">{item.calendar ? "Meeting note" : "What to do on this day"}<textarea className="mt-1 min-h-16 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground" {...text("step")} onChange={e => edit("step", e.target.value)} /></label>
      {item.kind === "task" && <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-current" aria-label={`Step completed: ${item.title}`} checked={item.state === "done"} disabled={busy && !flight.current || inactive || item.state === "carried"} onChange={e => void save({ state: e.target.checked ? "done" : "open" })} />Done for this day</label>}
      <div className="flex flex-wrap items-center gap-2">
        {item.taskId && (hasActiveChat || isLiveTask(item.taskStatus)) && <Button data-c247-ux-action={hasActiveChat ? "chat-open" : "chat-new"} type="button" size="sm" variant="outline" disabled={chatBusy} onClick={() => void openChat(item.taskId!, hasActiveChat)}><Icon name={hasActiveChat ? "MessageSquare" : "Plus"} aria-hidden="true" />{hasActiveChat ? "Open chat" : "New chat"}</Button>}
        {item.calendar && <><Button size="sm" variant="outline" disabled={busy && !flight.current} onClick={() => void save({ reportedMinutes: 0 })}>Did not attend</Button>{item.plannedMode === "manual" && <Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => void save({ restoreAuto: "planned" })}>Planned from calendar</Button>}{item.reportedMode === "manual" && <Button size="sm" variant="ghost" disabled={busy || dirty} onClick={() => void save({ restoreAuto: "reported" })}>Automatic reported time</Button>}</>}
        {item.taskId && item.reportedMode !== "estimate" && (item.reportedLocked || item.reportedMinutes !== null) && (item.actualMinutes ?? 0) > 0 && <Button size="sm" variant="outline" disabled={busy || dirty} onClick={() => void save({ restoreAuto: "reported" })}>Request AI estimate</Button>}
        {!item.removed && <Button size="sm" variant="ghost" disabled={busy && !flight.current} onClick={() => void save({ removed: true })}>Remove from day</Button>}
        <Button size="sm" variant="ghost" onClick={() => setHistory(!history)} aria-expanded={history}>Edit history</Button>
      </div>
      {item.kind === "task" && !item.removed && <div className="flex flex-wrap items-center gap-2"><Input type="date" aria-label={`Continuation date: ${item.title}`} className="h-8 w-40 bg-background" value={carryDate} onChange={e => setCarryDate(e.target.value)} /><Button variant="outline" size="sm" disabled={busy || item.state === "carried"} onClick={() => void carry()}>Continue on another day</Button></div>}
      {history && <ItemHistory id={item.id} />}
    </div>}
  </article>;
}

const longDate = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
const weekday = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** One week at a glance. Choosing a day opens it, choosing the total opens the
 * whole week, so a report needs no separate screen. */
function WeekStrip({ date, week, today, report, dayTotal, go }: { date: string; week: boolean; today: string; report: TimeReport; dayTotal: number; go: (path: string) => void }) {
  const totals = new Map<string, number>();
  for (const row of report.rows) for (const day of row.days) totals.set(day.date, (totals.get(day.date) ?? 0) + (day.reportedMinutes ?? 0));
  // The open day reflects an edit as soon as it is saved.
  if (!week) totals.set(date, dayTotal);
  const days = Array.from({ length: 7 }, (_, index) => shiftDay(report.from, index));
  const cell = "flex min-w-0 flex-col items-center gap-0.5 rounded-lg px-1 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  return <div role="group" aria-label="Week" className="grid grid-cols-4 gap-1 rounded-xl border border-border bg-card p-1 @xl:grid-cols-8">
    {days.map(day => { const minutes = totals.get(day) ?? 0, chosen = !week && day === date; return <button key={day} type="button" aria-label={`${longDate(day)}: ${formatMinutes(minutes)}`} aria-current={chosen ? "date" : undefined} onClick={() => go(`day/${day}`)} className={cn(cell, chosen ? "bg-foreground text-background" : "hover:bg-muted")}>
      <span className={cn(!chosen && "text-muted-foreground", day === today && "font-semibold underline underline-offset-4")}>{weekday(day)} {Number(day.slice(8))}</span><span className="text-sm font-medium tabular-nums">{minutes ? formatMinutes(minutes) : "—"}</span></button>; })}
    <button type="button" aria-label={`Whole week: ${formatMinutes(report.totals.reportedMinutes)}`} aria-current={week ? "true" : undefined} onClick={() => go(`report/week/${date}`)} className={cn(cell, week ? "bg-foreground text-background" : "hover:bg-muted")}>
      <span className={cn(!week && "text-muted-foreground")}>Week</span><span className="text-sm font-medium tabular-nums">{formatMinutes(report.totals.reportedMinutes)}</span></button>
  </div>;
}

/** Repeated meetings have one calendar entry per day. A week reads better with
 * one line per meeting. */
export function weekRows(rows: TimeReport["rows"]): TimeReport["rows"] {
  const merged = new Map<string, TimeReport["rows"][number]>();
  const add = (a: number | null, b: number | null) => a === null ? b : b === null ? a : a + b;
  for (const row of rows) {
    const key = row.kind === "meeting" ? `meeting:${row.title}` : row.key, previous = merged.get(key);
    merged.set(key, previous ? { ...previous, plannedMinutes: add(previous.plannedMinutes, row.plannedMinutes), actualMinutes: add(previous.actualMinutes, row.actualMinutes), reportedMinutes: add(previous.reportedMinutes, row.reportedMinutes),
      estimatedReported: previous.estimatedReported || row.estimatedReported, days: [...previous.days, ...row.days].sort((a, b) => a.date.localeCompare(b.date)) } : row);
  }
  return sortDayItems([...merged.values()]);
}

function AddTask({ taken, busy, add }: { taken: Set<string>; busy: boolean; add: (taskId: string) => void }) {
  const rpc = useUxRpc();
  const [query, setQuery] = useState(""), [tasks, setTasks] = useState<TaskCard[] | null>(null), [error, setError] = useState<string | null>(null);
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean), searching = words.length > 0;
  useEffect(() => {
    if (!searching) return;
    let live = true;
    rpc.call("list", { history: true }).then(value => { if (live) { setTasks(value.tasks); setError(null); } }, () => { if (live) setError("Tasks could not be loaded. Try again."); });
    return () => { live = false; };
  }, [rpc, searching]);
  const matches = searching ? (tasks ?? []).filter(task => !taken.has(task.id) && words.every(word => `${task.title} ${task.customer ?? ""}`.toLocaleLowerCase().includes(word)))
    .sort((a, b) => Number(isLiveTask(b.status)) - Number(isLiveTask(a.status))).slice(0, 6) : [];
  return <div className="px-4 py-3"><div className="relative"><Icon name="Plus" aria-hidden="true" className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" /><Input className="h-8 bg-background pl-8" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} aria-label="Add a task to this day" placeholder="Add a task to this day" /></div>
    <ErrorText error={error} />
    {searching && tasks && !matches.length && <p role="status" className="px-2 pt-2 text-xs text-muted-foreground">No matching tasks.</p>}
    {matches.length > 0 && <ul aria-label="Matching tasks" className="mt-1">{matches.map(task => <li key={task.id}><button type="button" disabled={busy} onClick={() => { add(task.id); setQuery(""); }} className="flex w-full items-baseline gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-50"><span className="min-w-0 flex-1 truncate">{task.title}</span><span className="text-xs text-muted-foreground">{taskStatusNames[task.status]}</span></button></li>)}</ul>}
  </div>;
}

export function DayPage({ date, week = false, threadId, focusTaskId }: { date: string; week?: boolean; threadId?: string; focusTaskId?: string }) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const load = useCallback(async () => {
    const [day, list, report] = await Promise.all([rpc.call("day", { date }), rpc.call("list", { history: false }), rpc.call("timeReport", { date, period: "week" })]);
    return { day, tasks: list.tasks, report };
  }, [rpc, date]);
  const { data, error, refresh } = useDaySnapshot(load);
  const [mutationError, setMutationError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [removedDate, setRemovedDate] = useState<string | null>(null);
  const showRemoved = removedDate === date;
  const flushers = useRef(new Map<string, Flush>());
  const chatFlight = useRef(false), mounted = useRef(true);
  const chatRequests = useRef(new Map<string, string>());
  const [openingChat, setOpeningChat] = useState(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const register = useCallback((id: string, flush: Flush | null) => { if (flush) flushers.current.set(id, flush); else flushers.current.delete(id); }, []);
  const route = week ? `report/week/${date}` : taskDayPath(date, focusTaskId);
  async function flushAll() { for (const flush of [...flushers.current.values()]) if (!await flush()) return false; return true; }
  useNavigationGuard(() => chatFlight.current ? Promise.resolve(false) : flushAll());
  async function go(path: string) {
    if (chatFlight.current) return;
    const target = focusTaskId && /^day\/\d{4}-\d{2}-\d{2}$/.test(path) ? `${path}/task/${focusTaskId}` : path;
    if (await flushAll()) navigate.toPluginPanel("desk", { subPath: withThread(target, threadId) });
  }
  async function openTask(id: string) { await go(`${id}/from/${route}`); }
  async function openDay(next: string) { if (dayDateSchema.safeParse(next).success) await go(taskDayPath(next, focusTaskId)); }
  const move = (next: string) => void (week ? go(`report/week/${next}`) : openDay(next));
  async function openChat(id: string, existing: boolean) {
    if (chatFlight.current) return;
    const finish = beginUxAction(existing ? "chat-open" : "chat-new");
    chatFlight.current = true; setOpeningChat(true); setMutationError(null);
    try {
      if (!await flushAll() || !mounted.current) { finish("error"); return; }
      const requestId = chatRequests.current.get(id) ?? crypto.randomUUID(); chatRequests.current.set(id, requestId);
      const session = await rpc.call("openChat", { taskId: id, requestId });
      if (!session.workerThreadId) throw new Error(session.error || "The chat is still starting. Try again.");
      if (!await flushAll() || !mounted.current) { finish("error"); return; }
      navigate.toThread(session.workerThreadId); finish("ok");
    } catch (cause) { finish("error"); if (mounted.current) setMutationError(cause instanceof Error ? cause.message : "Could not open the work chat. Try again."); }
    finally { chatFlight.current = false; if (mounted.current) setOpeningChat(false); }
  }
  async function action(work: () => Promise<unknown>) {
    if (busy || !await flushAll()) return;
    setBusy(true); setMutationError(null);
    try { await work(); await refresh(); }
    catch (e) { setMutationError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const today = localDay(new Date(), timeZone);
  const totals = week ? data?.report.totals : data?.day.totals, items = data?.day.items ?? [], removed = items.filter(i => i.removed).length;
  return <div className="@container h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-4 p-4 md:p-6">
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" className="w-8 px-0" aria-label="Previous week" onClick={() => move(shiftDay(date, -7))}><Icon name="ChevronLeft" aria-hidden="true" /></Button>
      <p className="text-sm font-medium tabular-nums">{data ? `${shortDate(data.report.from)} – ${shortDate(data.report.through)}` : shortDate(date)}</p>
      <Button size="sm" variant="ghost" className="w-8 px-0" aria-label="Next week" onClick={() => move(shiftDay(date, 7))}><Icon name="ChevronRight" aria-hidden="true" /></Button>
      {(date !== today || week) && <Button size="sm" variant="ghost" onClick={() => void openDay(today)}>Go to today</Button>}
      <Input type="date" aria-label="Go to date" value={date} className="ml-auto h-8 w-36 border-transparent text-muted-foreground hover:border-input" onChange={e => { if (dayDateSchema.safeParse(e.target.value).success) move(e.target.value); }} />
    </div>
    <ErrorText error={mutationError ?? error} />
    {!data && !error && <p role="status" className="text-sm text-muted-foreground">Opening the saved day…</p>}
    {data && totals && <>
      <WeekStrip date={date} week={week} today={today} report={data.report} dayTotal={data.day.totals.reportedMinutes} go={path => void go(path)} />
      <div className="flex flex-wrap items-baseline justify-between gap-3 px-1 pt-2"><h1 className="text-base font-medium">{week ? `Week of ${longDate(data.report.from)}` : longDate(date)}</h1><p className="text-sm text-muted-foreground"><span className="font-medium tabular-nums text-foreground">{formatMinutes(totals.reportedMinutes)}</span> reported</p></div>
      {totals.estimatedReported > 0 && <p role="status" className="px-1 text-sm text-muted-foreground">{totals.estimatedReported === 1 ? "One value is an estimate" : `${totals.estimatedReported} values are estimates`}. Review before reporting.</p>}
    </>}
    {data && week && <ul aria-label="Week by task" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{weekRows(data.report.rows).map(row => <li key={row.key} className="flex items-start gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">{row.taskId ? <button type="button" className="line-clamp-2 break-words text-left text-sm font-medium leading-5 hover:underline" onClick={() => void openTask(row.taskId!)}>{row.title}</button> : <p className="break-words text-sm font-medium leading-5">{row.title}</p>}
        <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs leading-5 text-muted-foreground">{row.days.map(day => <button type="button" key={`${day.itemId}:${day.date}`} className="tabular-nums hover:text-foreground hover:underline" onClick={() => void openDay(day.date)}>{shortDate(day.date)} · {formatMinutes(day.reportedMinutes)}{day.estimatedReported ? " (estimate)" : ""}</button>)}</div></div>
      <span className="text-sm tabular-nums">{formatMinutes(row.reportedMinutes)}</span></li>)}
      {!data.report.rows.length && <li className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing recorded this week.</li>}</ul>}
    {data && !week && <>
      <section aria-label="Entries" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {/* Keep hidden rows mounted so an in-flight save retains its draft and navigation guard. */}
        {sortDayItems(items).map(item => <DayRow key={item.id} item={item} hidden={item.removed && !showRemoved} focused={item.taskId === focusTaskId && (!item.removed || showRemoved)} refresh={refresh} register={register} openTask={openTask} openDay={openDay} openChat={openChat} hasActiveChat={Boolean(data.tasks.find(t => t.id === item.taskId)?.activeSession)} chatBusy={openingChat} />)}
        {!items.some(i => !i.removed) && <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing recorded for this day.</p>}
        <AddTask key={date} taken={new Set(items.filter(i => !i.reportOnly).flatMap(i => i.taskId ?? []))} busy={busy} add={taskId => void action(() => rpc.call("dayAdd", { date, taskId, requestId: crypto.randomUUID() }))} />
      </section>
      {removed > 0 && <label className="flex items-center gap-2 px-1 text-xs text-muted-foreground"><input type="checkbox" checked={showRemoved} onChange={e => setRemovedDate(e.target.checked ? date : null)} /> Show removed ({removed})</label>}
    </>}
    {data && totals && <details className="rounded-xl border border-border px-4 py-3"><summary className="cursor-pointer text-sm text-muted-foreground">Planning, calendar and agent time</summary><div className="mt-4 space-y-4">
      <dl className="flex flex-wrap gap-x-6 gap-y-1 text-sm"><div className="flex gap-2"><dt className="text-muted-foreground">Planned</dt><dd className="tabular-nums">{formatMinutes(totals.plannedMinutes)}</dd></div><div className="flex gap-2"><dt className="text-muted-foreground">Agent time and meetings</dt><dd className="tabular-nums">{formatMinutes(totals.actualMinutes)}</dd></div></dl>
      {!week && <><DayPlannerControl key={date} date={date} beforeStart={flushAll} refreshDay={refresh} />
        <DayParameters config={data.day.config} register={register} refresh={refresh} planned={data.day.totals.plannedMinutes} />
        <CalendarStatus date={date} /></>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground"><p className="min-w-48 flex-1">Agent time adds up completed runs, without approval and question waits. Your own reading and checking is not measured, so reported time is separate.{data.day.agentTime?.checkedAt ? ` Checked ${eventTime(data.day.agentTime.checkedAt, timeZone)}, tracking since ${data.day.agentTime.from}.` : ""}</p><Button size="sm" variant="outline" disabled={busy || data.day.agentTime?.running} onClick={() => void action(() => rpc.call("agentTimeSync", {}))}>Refresh agent time</Button>{data.day.agentTime?.errors.length ? <p role="alert" className="w-full whitespace-pre-wrap text-destructive">Some measurements could not be refreshed. Saved time is preserved. {data.day.agentTime.errors.join("\n")}</p> : null}</div>
    </div></details>}
  </div></div>;
}

function DayParameters({ config, register, refresh, planned }: { config: DayView["config"]; register: (id: string, flush: Flush | null) => void; refresh: () => Promise<void>; planned: number }) {
  const rpc = useUxRpc();
  const [draft, setDraft] = useState({ capacity: inputTime(config.capacityMinutes), note: config.note });
  const [dirty, setDirty] = useState(false), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), [error, setError] = useState<string | null>(null);
  const pending = useRef({ draft, dirty: false, revision: config.revision });
  const focusedField = useRef<keyof typeof draft | null>(null);
  const flight = useRef<Promise<boolean> | null>(null), retry = useRef<{ key: string; id: string } | null>(null);
  useLayoutEffect(() => {
    if (!pending.current.dirty && !flight.current && config.revision >= pending.current.revision) {
      const next = { capacity: inputTime(config.capacityMinutes), note: config.note };
      if (focusedField.current && config.revision === pending.current.revision) next[focusedField.current] = pending.current.draft[focusedField.current];
      pending.current = { draft: next, dirty: false, revision: config.revision }; setDraft(next);
    }
  }, [config.revision, config.capacityMinutes, config.note, dirty, busy]);
  function change(field: keyof typeof draft, value: string) {
    pending.current = { ...pending.current, draft: { ...pending.current.draft, [field]: value }, dirty: true };
    setDraft(pending.current.draft); setDirty(true); setError(null); setSaved(false);
  }
  function save(): Promise<boolean> {
    if (flight.current) return flight.current;
    if (!pending.current.dirty) return Promise.resolve(true);
    flight.current = Promise.resolve().then(async () => {
      setBusy(true); setError(null);
      try {
        do {
          const snapshot = pending.current;
          const body = { date: config.date, revision: snapshot.revision, capacityMinutes: parseMinutes(snapshot.draft.capacity), note: snapshot.draft.note };
          const key = JSON.stringify(body);
          if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
          const result = await rpc.call("dayConfig", { ...body, requestId: retry.current.id });
          const changed = pending.current.draft !== snapshot.draft;
          const next = changed ? pending.current.draft : { capacity: inputTime(result.capacityMinutes), note: result.note };
          if (focusedField.current) next[focusedField.current] = pending.current.draft[focusedField.current];
          pending.current = { draft: next, dirty: changed, revision: result.revision };
          setDraft(next); setDirty(changed); retry.current = null;
          await refresh();
        } while (pending.current.dirty);
        setSaved(true); return true;
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); await refresh(); return false; }
      finally { flight.current = null; setBusy(false); }
    }); return flight.current;
  }
  const saveLatest = useRef(save);
  useLayoutEffect(() => { saveLatest.current = save; });
  useEffect(() => {
    if (!dirty || busy || error) return;
    const timer = setTimeout(() => void saveLatest.current(), 600);
    return () => clearTimeout(timer);
  }, [draft, dirty, busy, error]);
  useEffect(() => { register("config", () => saveLatest.current()); return () => register("config", null); }, [register]);
  return <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer text-sm">Day settings{config.capacityMinutes !== null ? ` · available ${formatMinutes(config.capacityMinutes)} · ${planned <= config.capacityMinutes ? `free ${formatMinutes(config.capacityMinutes - planned)}` : `over capacity by ${formatMinutes(planned - config.capacityMinutes)}`}` : ""}</summary><div className="mt-3 space-y-3"><label className="block text-xs text-muted-foreground">How much time is available?<Input className="mt-1 max-w-48" value={draft.capacity} aria-label="Available time" placeholder="For example, 5h" onChange={e => change("capacity", e.target.value)} onFocus={() => { focusedField.current = "capacity"; }} onBlur={() => { focusedField.current = null; if (!error) void save(); }} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void save(); } }} /></label><label className="block text-xs text-muted-foreground">Day note<textarea className="mt-1 min-h-16 w-full rounded-lg border border-input bg-transparent p-2 text-sm text-foreground" value={draft.note} onChange={e => change("note", e.target.value)} onFocus={() => { focusedField.current = "note"; }} onBlur={() => { focusedField.current = null; if (!error) void save(); }} /></label><ErrorText error={error} />{(dirty || busy || saved) && <p role="status" className="text-xs text-muted-foreground">{busy ? "Saving…" : error ? "Not saved" : dirty ? "Waiting to save…" : "Saved"}</p>}{dirty && error && <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => void save()}>Retry save</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => { pending.current.dirty = false; retry.current = null; setDirty(false); setError(null); setSaved(false); }}>Discard edit</Button></div>}</div></details>;
}

export function TaskTimeSummary({ taskId, threadId, initialDate }: { taskId: string; threadId?: string; initialDate?: string }) {
  const timeZone = usePlanningTimeZone();
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const read = useCallback(() => rpc.call("taskTime", { taskId }), [rpc, taskId]);
  const { data, error } = useDaySnapshot(read);
  const [date, setDate] = useState(initialDate && dayDateSchema.safeParse(initialDate).success ? initialDate : localDay(new Date(), timeZone)), [busy, setBusy] = useState(false), [mutationError, setMutationError] = useState<string | null>(null);
  async function plan() {
    if (busy) return;
    setBusy(true); setMutationError(null);
    try { dayDateSchema.parse(date); const day = await rpc.call("day", { date }); if (!day.items.some(i => i.taskId === taskId)) await rpc.call("dayAdd", { date, taskId, plannedMinutes: 0, requestId: crypto.randomUUID() }); navigate.toPluginPanel("desk", { subPath: taskDayPath(date, taskId, threadId) }); }
    catch (e) { setMutationError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <section aria-label="Task time" className="space-y-2"><h2 className="text-sm font-medium">Time</h2>
    <p className="text-sm tabular-nums">{data ? formatMinutes(data.reportedMinutes) : "…"} reported{data?.estimatedReported ? ", includes estimates" : ""}</p>
    <p className="text-xs tabular-nums text-muted-foreground">Planned {data ? formatMinutes(data.plannedMinutes) : "…"} · agents {data ? formatMinutes(data.actualMinutes) : "…"}</p>
    <div className="flex flex-wrap gap-2"><Input type="date" aria-label="Schedule task for a date" className="h-8 w-36" value={date} onChange={e => setDate(e.target.value)} /><Button variant="outline" size="sm" disabled={busy} onClick={() => void plan()}>Log time</Button></div>
    <ErrorText error={mutationError ?? error} /></section>;
}
