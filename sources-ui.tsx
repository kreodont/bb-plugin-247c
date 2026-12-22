import { useCallback, useRef, useState } from "react";
import { useBbNavigate, type NewThreadRequest } from "@get-bb/plugin-sdk/app";
import type { StartInput, SyncRun, SyncSource } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Input } from "./components/ui/input.js";
import { CalendarStatus } from "./day-app.js";
import { date, ErrorNotice, Pill, ProjectThreadComposer, sourceNames, useSnapshot } from "./desk-ui.js";
import { cn } from "./lib/utils.js";
import { SyncCandidateCard } from "./proposal-ui.js";
import { SourceCoverageCard } from "./source-coverage-ui.js";
import { SourceConnectionDiagnostics } from "./source-diagnostics-ui.js";
import { UpdaterHealthBanner, useUpdaterHealth } from "./updater-health-ui.js";
import { useUxRpc } from "./ux-app.js";

const syncStatusNames: Record<SyncRun["status"], string> = { starting: "Starting", working: "Checking sources", completed: "Check completed", partial: "Partially checked", blocked: "Check interrupted", cancelled: "Stopped" };
const syncActive = (run?: SyncRun) => Boolean(run && ["starting", "working"].includes(run.status));

/** How collection is doing. Decisions about what it found live in the task list. */
export function SourcesPage() {
  const { data: updater, error: updaterError, refresh: refreshUpdater } = useUpdaterHealth();
  const [launchNotice, setLaunchNotice] = useState<string | null>(null);
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const [starting, setStarting] = useState(false);
  const [manual, setManual] = useState(false);
  const [since, setSince] = useState(() => { const d = new Date(Date.now() - 86400000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); });
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const requestId = useRef(crypto.randomUUID());
  const load = useCallback(async () => ({ sync: await rpc.call("syncState", {}) }), [rpc]);
  const { data, error, refresh } = useSnapshot(load);
  const latest = data?.sync.runs[0];
  const active = data?.sync.runs.find(syncActive);
  const externalUpdater = Boolean(updater?.configured && updater.mode !== "native");
  const pastRuns = externalUpdater ? data?.sync.runs ?? [] : data?.sync.runs.slice(1) ?? [];
  const reviewed = data?.sync.candidates.filter(c => c.status !== "pending") ?? [];
  const [showReviewed, setShowReviewed] = useState(false);
  async function action(fn: () => Promise<unknown>): Promise<boolean> {
    if (locked.current) return false;
    locked.current = true; setBusy(true); setMutationError(null);
    try { await fn(); await refresh(); return true; }
    catch (cause) { setMutationError(cause instanceof Error ? cause.message : String(cause)); await refresh(); return false; }
    finally { locked.current = false; setBusy(false); }
  }
  async function startUpdater() {
    setLaunchNotice(null);
    await action(async () => {
      const result = await rpc.call("updaterStart", { requestId: requestId.current });
      requestId.current = crypto.randomUUID();
      if (result.status === "failed") throw new Error("The configured updater could not start. Check the updater status for details.");
      setLaunchNotice(result.alreadyRunning ? "The configured source check is already running."
        : result.status === "skipped" ? "The check was not started. Another run may already be in progress; see updater status."
        : "The configured source check has been started. Collection and analysis progress appear in updater status.");
    });
  }
  async function startQuickCheck() {
    setLaunchNotice(null);
    await action(async () => {
      const result = await rpc.call("syncQuickStart", { requestId: requestId.current });
      requestId.current = crypto.randomUUID();
      if (result.run.error) throw new Error(result.run.error);
      setLaunchNotice(result.alreadyRunning ? "A check is already running. Progress is shown below."
        : syncActive(result.run) ? "Check started. Progress is shown below."
        : "Check finished. Results are shown below.");
    });
  }
  async function start(request: NewThreadRequest) {
    setMutationError(null);
    try {
      if (manual && (!since || Number.isNaN(new Date(since).getTime()))) throw new Error("Choose a start date and time.");
      const run = await rpc.call("syncStart", { requestId: requestId.current, since: manual ? new Date(since).toISOString() : null, request: request as unknown as StartInput["request"] });
      requestId.current = crypto.randomUUID(); setStarting(false); await refresh();
      if (run.error) setMutationError(run.error);
    } catch (cause) { setMutationError(cause instanceof Error ? cause.message : String(cause)); throw cause; }
  }
  return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-5 p-4 md:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-xl font-medium">Updates</h1><p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">New requests and task updates come from here. Anything that needs your decision appears in Tasks.</p></div>{!starting && <div className="flex flex-wrap gap-2"><Button disabled={busy || !data || !updater || Boolean(updaterError) || updater.running || (!externalUpdater && Boolean(active))} onClick={() => externalUpdater ? void startUpdater() : void startQuickCheck()}>{updater?.running || (!externalUpdater && active) ? "Check running…" : busy ? "Starting…" : "Check for updates"}</Button>{updater && !externalUpdater && <Button variant="outline" disabled={busy || !data || Boolean(active) || Boolean(updaterError)} onClick={() => { setLaunchNotice(null); setMutationError(null); setStarting(true); }}>Custom check…</Button>}</div>}</div>
    <ErrorNotice error={mutationError ?? updaterError ?? error} retry={() => { refreshUpdater(); void refresh(); }} />
    <UpdaterHealthBanner />
    {launchNotice && <p role="status" className="text-sm text-muted-foreground">{launchNotice}</p>}
    <div className="grid gap-3 md:grid-cols-3">{(updater?.sourceCoverage?.length ? updater.sourceCoverage.map(item => item.source) : Object.keys(latest?.ranges ?? { gmail: {}, slack: {}, jira: {} }) as SyncSource[]).map((source) => {
      const coverage = updater?.sourceCoverage?.find(item => item.source === source);
      if (coverage) return <SourceCoverageCard key={source} coverage={coverage} name={sourceNames[source]} date={date} />;
      const report = latest?.reports.find((r) => r.source === source);
      const checkpoint = data?.sync.checkpoints[source];
      return <section key={source} className="rounded-xl border border-border bg-card p-4"><h2 className="font-medium">{sourceNames[source]}</h2><p className="mt-2 text-xs text-muted-foreground">{checkpoint ? `Fully checked through ${date(checkpoint)}` : latest && data ? `Full coverage not confirmed since ${date(data.sync.nextSince[source])}` : "First run: last 24 hours"}</p>{latest && <><p className={cn("mt-3 text-sm", report && report.status !== "complete" && "text-destructive")}>{active ? active.collection?.phase === "collecting" ? "Loading data…" : "The model is analyzing the export…" : report?.status === "complete" ? "Checked" : report?.status === "partial" ? "Partially checked" : report?.status === "unavailable" ? "Unavailable" : syncStatusNames[latest.status]}</p>{report && <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-muted-foreground">{report.detail}<br />Candidates: {report.scanned} · threads/issues read: {report.threadsRead}</p>}</>}</section>;
    })}</div>
    {starting && !active && !externalUpdater && <section className="space-y-4 rounded-xl border border-border p-4"><div className="flex items-center justify-between"><h2 className="font-medium">Custom check</h2><Button size="sm" variant="ghost" onClick={() => setStarting(false)}>Cancel</Button></div><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />Set a start date</label>{manual ? <div><label htmlFor="sync-since" className="mb-1.5 block text-xs text-muted-foreground">From date and time · {Intl.DateTimeFormat().resolvedOptions().timeZone}</label><Input id="sync-since" type="datetime-local" value={since} onChange={(e) => setSince(e.target.value)} /></div> : <p className="text-sm text-muted-foreground">Continue from each source's last complete check. If a source was unavailable, its missed interval will be checked.</p>}<p className="text-xs leading-relaxed text-muted-foreground">Sources will be loaded through the configured login. Choose any available model to analyze the data; you can also specify what to focus on.</p><ProjectThreadComposer purpose="sync" defaultReasoningLevel="medium" defaultPermissionMode="accept-edits" initialPrompt="Analyze email, Slack and Jira updates and prepare proposals for 247C tasks." placeholder="Additional instructions for this check" layout="document" draftKey="247c-source-sync" onSubmit={start} /></section>}
    <CalendarStatus />
    {latest && !externalUpdater && <SourceConnectionDiagnostics attempts={latest.connectionAttempts} date={date} />}
    {latest && !externalUpdater && <section className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-4"><Pill attention={syncActive(latest) || latest.status === "partial" || latest.status === "blocked"}>{syncStatusNames[latest.status]}</Pill><span className="mr-auto text-xs text-muted-foreground">{date(latest.startedAt)}{latest.collection && ` · ${latest.collection.phase === "collecting" && syncActive(latest) ? "loading" : "loaded"} ${latest.collection.reads} threads/issues in ${Math.round(latest.collection.elapsedMs / 1000)} s`}{latest.analysis && ` · ${latest.analysis.modelSkipped ? "no changes to analyze · model not used" : `${latest.analysis.documents} documents to analyze · ${latest.analysis.reusedDocuments} unchanged documents reused`}`} · proposals {latest.suggestions}{latest.duplicates ? ` · duplicates ${latest.duplicates}` : ""}</span>{latest.threadId && <Button size="sm" variant="outline" onClick={() => navigate.toThread(latest.threadId!)}>Check conversation</Button>}{active && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action(() => rpc.call("syncCancel", { runId: active.id }))}>Stop check</Button>}{latest.error && <p className="w-full text-sm text-destructive">{latest.error}</p>}{latest.manualSince && <p className="w-full text-xs text-muted-foreground">From {date(latest.manualSince)} to {date(latest.until)}. A manual date later than the previous checkpoint does not advance it, so the unchecked interval is preserved.</p>}</section>}
    {Boolean(data?.sync.pending) && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 p-4"><p className="text-sm">{data!.sync.pending} {data!.sync.pending === 1 ? "finding waits" : "findings wait"} for your decision.</p><Button size="sm" variant="outline" onClick={() => navigate.toPluginPanel("desk", { subPath: "tasks" })}>Show in Tasks</Button></div>}
    {pastRuns.length > 0 && <details className="rounded-xl border border-border p-4"><summary className="cursor-pointer text-sm">Check history · {pastRuns.length}</summary><div className="mt-3 space-y-4">{pastRuns.map((run) => <div key={run.id} className="border-t border-border pt-3"><div className="flex flex-wrap items-center gap-2 text-sm"><span>{date(run.startedAt)} · {syncStatusNames[run.status]} · proposals {run.suggestions}</span>{run.threadId && <Button size="sm" variant="ghost" onClick={() => navigate.toThread(run.threadId!)}>Open chat</Button>}</div>{run.payloadRetiredAt && <p className="mt-1 text-xs text-muted-foreground">Full export expired under the storage policy. Findings and cited evidence are preserved.</p>}{run.reports.map((r) => <p key={r.source} className="mt-1 text-xs text-muted-foreground">{sourceNames[r.source]} · from {date(run.ranges[r.source].since)} to {date(run.until)} · {r.status === "complete" ? "checked" : r.status === "partial" ? "partial" : "unavailable"}: {r.detail}</p>)}{run.error && <p className="mt-1 text-xs text-destructive">{run.error}</p>}<SourceConnectionDiagnostics attempts={run.connectionAttempts} date={date} /></div>)}</div></details>}
    {reviewed.length > 0 && <details className="rounded-xl border border-border p-4" onToggle={event => { if (event.currentTarget.open) setShowReviewed(true); }}><summary className="cursor-pointer text-sm">Reviewed findings · {reviewed.length}</summary>{showReviewed && <div className="mt-3 space-y-4">{reviewed.map(candidate => <SyncCandidateCard key={candidate.id} candidate={candidate} action={action} busy={busy} />)}</div>}</details>}
  </div></div>;
}
