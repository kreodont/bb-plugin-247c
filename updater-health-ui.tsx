import { useCallback, useEffect, useState } from "react";
import { useBbNavigate, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./contracts.js";
import type { UpdaterHealthState } from "./updater-health-contracts.js";
import type { UpdateStatus } from "./navigation.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { Row } from "./desk-ui.js";
import { useTaskListShown } from "./task-list-presence.js";
import { coverageDetail, incompleteCoverage, isRoutineCoverageDeferral } from "./source-coverage-health.js";

export function useUpdaterHealth() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<UpdaterHealthState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  useRealtime("updater-health-changed", refresh);
  useRealtime("desk-changed", refresh);
  useEffect(() => {
    const timer = setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [refresh]);
  useEffect(() => {
    let mounted = true;
    rpc.call("updaterHealth", {}).then(value => { if (mounted) { setData(value); setError(null); } }, () => {
      if (mounted) setError("Unable to read updater status. The task list may be out of date.");
    });
    return () => { mounted = false; };
  }, [rpc, revision]);
  return { data, error, refresh };
}
function timestamp(value: number | null, zone: string) {
  return value === null ? "None recorded in recent history" : new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone,
  }).format(value);
}
function HealthDetails({ data }: { data: UpdaterHealthState }) {
  const gaps = incompleteCoverage(data.sourceCoverage);
  return <>
    <p className="mt-1 whitespace-pre-wrap break-words text-sm">{data.detail}</p>
    {gaps.length > 0 && !data.incidentId?.startsWith("coverage/") && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{coverageDetail(gaps, data.timeZone)}</p>}
    {data.calendarAlert && data.calendar && <div className="mt-2 rounded border border-destructive/30 p-2" aria-label="Calendar sync error"><p className="font-medium">Calendar sync failed</p><p className="text-sm whitespace-pre-wrap break-words">{data.calendar.lastError ?? data.calendar.message}</p><p className="mt-1 text-xs">Last successful calendar sync: {timestamp(data.calendar.completedAt ? Date.parse(data.calendar.completedAt) : null, data.timeZone)} · {data.timeZone}</p>{data.calendar.status === "running" && <p className="text-xs">Retry in progress. This warning remains until the calendar is updated successfully.</p>}</div>}
    <p className="mt-2 text-xs text-muted-foreground">Last successful run: {timestamp(data.lastSuccessAt, data.timeZone)} · {data.timeZone}</p>
    {data.running && <p className="mt-1 text-sm">{data.calendarAlert ? "The overall source check is running. Calendar status is shown above." : data.status === "waiting" ? "A check is running. Saved records will be analyzed in batches." : "A new check is running. This warning remains until recovery is confirmed."}</p>}
    {data.pendingRecords > 0 && <p className="mt-1 text-sm">Records awaiting analysis: {data.pendingRecords}</p>}
  </>;
}

export function analysisStateLabel(state: string) {
  return ({ launching: "Starting analysis", analyzing: "Analyzing", ready: "Saved; import pending",
    imported: "Imported", failed: "Needs repair" } as Record<string, string>)[state] ?? state;
}
function SavedAnalysisAttempt({ threadId }: { threadId: string }) {
  const rpc = useRpc<typeof rpcContract>();
  const [text, setText] = useState<string | null>(null);
  return <div><Button size="sm" variant="outline" onClick={() => {
    if (text !== null) { setText(null); return; }
    rpc.call("scriptAnalysisAttempt", { threadId }).then(attempt => setText(attempt
      ? JSON.stringify(attempt, null, 2) : "No saved submission is available."), () => setText("Could not load the saved submission. Try again."));
  }}>{text === null ? "View saved submission" : "Hide saved submission"}</Button>
    {text !== null && <pre aria-label="Saved analysis submission" className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap break-words rounded border p-2 text-xs">{text}</pre>}
  </div>;
}

function isAdvisory(data: UpdaterHealthState | null) {
  return Boolean(data && !data.calendarAlert && (data.status === "waiting" || data.status === "partial"));
}

/** Collection status on the Updates page, healthy or not. */
export function UpdaterHealthBanner() {
  const { data, error } = useUpdaterHealth();
  const navigate = useBbNavigate();
  if (error) return <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 text-sm">{error}</div>;
  if (!data?.configured) return null;
  const waiting = isAdvisory(data), analysis = data.analysisThreads ?? [];
  return <section role={data.alert && !waiting ? "alert" : "status"} aria-label="Source updater status" className={`max-h-64 overflow-auto rounded-xl border p-4 ${waiting ? "border-amber-400/60 bg-amber-400/10" : data.alert ? "border-destructive/40 bg-destructive/5" : "border-border"}`}>
    <p className={`font-medium ${waiting ? "text-amber-800 dark:text-amber-300" : data.alert ? "text-destructive" : ""}`}>{data.title}</p>
    <HealthDetails data={data} />
    {analysis.length > 0 && <div className="mt-2">
      <Button size="sm" variant="outline" onClick={() => navigate.toThread(analysis[0].threadId)}>Analysis conversation</Button>
      <span className="ml-2 text-xs">{analysisStateLabel(analysis[0].state)} · {analysis[0].model} · {analysis[0].reasoningLevel}</span>
      <details className="mt-2 text-xs"><summary>Analysis history · {analysis.length}</summary>{analysis.map(thread => <div key={thread.threadId} className="mt-1"><Button size="sm" variant="ghost" onClick={() => navigate.toThread(thread.threadId)}>{thread.title}</Button> · {analysisStateLabel(thread.state)}{thread.error && <p>{thread.error}</p>}{thread.hasSavedAttempt && <SavedAnalysisAttempt threadId={thread.threadId} />}</div>)}</details>
    </div>}
    {data.nextRunAt && <p className="mt-2 text-xs text-muted-foreground">Next scheduled run: {timestamp(data.nextRunAt, data.timeZone)}</p>}
  </section>;
}

/** Queued analysis and routine deferrals resolve themselves; everything else
 * means new work may be missing from the panel. */
export function needsAttention({ data, error }: Pick<ReturnType<typeof useUpdaterHealth>, "data" | "error">) {
  return Boolean(error) || Boolean(data?.alert) && !(isAdvisory(data) && data!.status !== "partial") && !isRoutineCoverageDeferral(data);
}

/** The header shows when the sources were last read. The date replaces the time
 * once that was not today. */
export function updateStatus({ data, error }: Pick<ReturnType<typeof useUpdaterHealth>, "data" | "error">, now = Date.now()): UpdateStatus | undefined {
  if (!data && !error) return undefined;
  const format = (options: Intl.DateTimeFormatOptions) => (value: number) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: data?.timeZone }).format(value);
  const day = format({ day: "numeric", month: "short" }), time = format({ hour: "2-digit", minute: "2-digit" }), alert = needsAttention({ data, error });
  const last = data?.lastSuccessAt, next = data?.nextRunAt;
  return {
    when: last ? day(last) === day(now) ? time(last) : day(last) : null,
    detail: [error ?? (alert ? data!.title : null), data?.running ? "Checking now" : null, last ? `Last check ${day(last)}, ${time(last)}` : "No completed check yet", next ? `Next ${day(next)}, ${time(next)}` : null].filter(Boolean).join(". "),
    tone: !alert ? "ok" : !error && isAdvisory(data) ? "partial" : "failed", running: Boolean(data?.running),
  };
}

export function SourceAlertRow({ health }: { health: ReturnType<typeof useUpdaterHealth> }) {
  const navigate = useBbNavigate(), { data, error } = health;
  if (!needsAttention(health)) return null;
  const partial = !error && isAdvisory(data);
  return <Row label="Source updater status" title={error ? "Source checks: status unavailable" : data!.title}
    marker={<Icon name="AlertCircle" aria-hidden="true" className={`size-4 ${partial ? "text-amber-600 dark:text-amber-400" : "text-destructive"}`} />}
    line={<p role={partial ? "status" : "alert"} className="line-clamp-3 whitespace-pre-wrap break-words">{error ?? (data!.calendarAlert ? data!.calendar?.lastError ?? data!.calendar?.message ?? "Meetings and day totals may be out of date." : data!.detail)}</p>}
    actions={<Button size="sm" variant="outline" onClick={() => navigate.toPluginPanel("desk", { subPath: "updates" })}>Details</Button>} />;
}

export function UpdaterHealthBadge() {
  const { data, error } = useUpdaterHealth();
  const navigate = useBbNavigate();
  if (!needsAttention({ data, error })) return null;
  const label = error ? "Source updater status unavailable" : data!.title;
  return <button type="button" data-c247-updater-shortcut="" aria-label={label} title={`${label}. Open Updates`}
    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full font-bold text-white ${!error && data?.status === "partial" && !data.calendarAlert ? "bg-amber-600" : "bg-destructive"}`}
    onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); navigate.toPluginPanel("desk", { subPath: "updates" }); }}>!</button>;
}

const DISMISSED_KEY = "247c:updater-dismissed-incident";
export function UpdaterHealthNotification() {
  const { data, error } = useUpdaterHealth();
  const navigate = useBbNavigate(), listed = useTaskListShown();
  const [dismissed, setDismissed] = useState<string | null>(() => { try { return localStorage.getItem(DISMISSED_KEY); } catch { return null; } });
  useEffect(() => {
    const changed = (event: StorageEvent) => { if (event.key === DISMISSED_KEY) setDismissed(event.newValue); };
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, []);
  useEffect(() => {
    if (!error && data?.configured && !data.alert) {
      setDismissed(null);
      try { localStorage.removeItem(DISMISSED_KEY); } catch { /* Keep the in-memory state. */ }
    }
  }, [data?.configured, data?.alert, error]);
  const incident = error ? "monitor-unavailable" : data?.incidentId;
  if (listed || !incident || incident === dismissed || (!error && (!data?.alert || isAdvisory(data)))) return null;
  const dismiss = () => { setDismissed(incident); try { localStorage.setItem(DISMISSED_KEY, incident); } catch { /* The banner remains visible. */ } };
  return <aside role="alert" aria-label="247C updater notification" className="fixed bottom-4 right-4 z-50 w-96 max-w-[calc(100vw-2rem)] rounded-xl border border-destructive/50 bg-background p-4 shadow-lg">
    <div className="flex items-start gap-3"><Icon name="AlertCircle" className="mt-0.5 size-5 shrink-0 text-destructive" /><div className="min-w-0 flex-1">
      <p className="font-medium">247C: {error ? "updater status unavailable" : data!.title}</p>
      <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words text-sm">{error ?? (data?.calendarAlert ? "Calendar sync failed. Meetings and day totals may be out of date." : data?.incidentId?.startsWith("coverage/") ? data.detail : "Source checks need attention. An empty task list does not mean there is no new work.")}</p>
      {data && <p className="mt-2 text-xs text-muted-foreground">{data.calendarAlert ? "Last successful calendar sync" : "Last successful run"}: {timestamp(data.calendarAlert ? (data.calendar?.completedAt ? Date.parse(data.calendar.completedAt) : null) : data.lastSuccessAt, data.timeZone)} · {data.timeZone}</p>}
      <div className="mt-3 flex gap-2"><Button size="sm" onClick={() => { navigate.toPluginPanel("desk", { subPath: "updates" }); dismiss(); }}>Open updates</Button><Button size="sm" variant="ghost" onClick={dismiss}>Dismiss notification</Button></div>
    </div></div>
  </aside>;
}
