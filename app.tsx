import { AutomaticWorkPage, ThreadFinishWithoutTimeAction } from "./automatic-work-ui.js";
import { BacklogPage } from "./backlog-ui.js";
import { CreateTaskDialog } from "./create-task-ui.js";
import { SearchShortcut } from "./search-shortcut.js";
import { registerFileEditor } from "./file-editor/app.js";
import { PatchWindowLinks } from "./file-editor/window-links.js";
import { HomePage } from "./home-ui.js";
import { KnowledgePage } from "./knowledge-ui.js";
import { createReviewActivityIndicator, ReviewActivityIcon, ReviewReadyIcon, REVIEW_ACTIVITY_ICON, REVIEW_READY_ICON } from "./review-activity-ui.js";
import { ReviewFailureBadge, ReviewFailureNotification } from "./review-failures-ui.js";
import { ReportedEditor } from "./reported-editor.js";
import { SourcesPage } from "./sources-ui.js";
import { SystemPage } from "./system-ui.js";
import { UxScope, UxRecorder, UxPageView, useUxRpc } from "./ux-app.js";
import { UpdaterHealthBadge, UpdaterHealthNotification, updateStatus, useUpdaterHealth } from "./updater-health-ui.js";
import { PlanningTimeZone, usePlanningTimeZone } from "./day-zone.js";
import { ProposalCard } from "./proposal-ui.js";
import { sourceHref, sourceUrl } from "./task-sources.js";
import { SlackBrowserLinks } from "./slack-browser-links.js";
import { mountSidebarShortcut } from "./sidebar-shortcut.js";
import { SidebarPluginLinks } from "./sidebar-plugin-links.js";
import { TaskSwitcher, openTaskSwitcher } from "./task-switcher.js";
import { SessionDetails, SessionProposal, TaskPage } from "./task-ui.js";
import { ThreadTerminalAction } from "./thread-terminal.js";
import { threadActionClass, threadActionTone } from "./thread-action-style.js";
import { PagePinnedFiles, ThreadPinnedFiles } from "./pinned-files-ui.js";
import { NavigationFrame } from "./navigation.js";
import { deskRoute, taskDayPath, taskProposalPath, taskReviewPath, withThread } from "./desk-routes.js";
import { BackLink, date, ErrorNotice, priorityFor, useSnapshot } from "./desk-ui.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { definePluginApp, useSettings, useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { PluginNavPanelProps, PluginThreadHeaderActionProps } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { UxPage } from "./ux-contracts.js";
import { Button } from "./components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog.js";
import { Icon } from "./components/ui/icon.js";
import { cn } from "./lib/utils.js";
import { DayPage } from "./day-app.js";
import { dayDateSchema, formatMinutes, localDay, DAY_TIME_ZONE } from "./day-contracts.js";

function ThreadSessionControl({ threadId, isCompactViewport, action }: PluginThreadHeaderActionProps & { action: "task" | "finish" }) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const load = useCallback(() => rpc.call("threadSession", { threadId }), [rpc, threadId]);
  const { data, error, refresh } = useSnapshot(load);
  const [busy, setBusy] = useState(false);
  const finishing = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const session = data?.session;
  if (!session) return null;

  const canFinish = session.mode === "conversation" && session.workerThreadId === threadId && session.status === "working";
  const failedReview = session.mode === "conversation" && session.status === "blocked" && Boolean(session.finishedAt);
  const reviewing = session.workerThreadId === threadId && ["collecting", "review_starting", "reviewing"].includes(session.status);
  const reviewThreadId = session.status === "reviewing" ? session.reviewerThreadId : null;
  if (action === "finish" && !canFinish && !failedReview && !reviewing) return null;
  const label = action === "task" ? "Open task" : failedReview ? "Review failed" : reviewing ? reviewThreadId ? "Open review" : "Starting review…" : busy ? "Finishing…" : error ? "Refresh session" : "Finish session";
  async function finish() {
    if (!session || finishing.current) return;
    finishing.current = true; setBusy(true);
    try { await rpc.call("finish", { sessionId: session.id }); }
    catch (cause) { toast.error("Could not finish the session", { description: cause instanceof Error ? cause.message : String(cause) }); }
    finally { await refresh(); finishing.current = false; setBusy(false); }
  }
  async function openReview() {
    if (finishing.current) return;
    finishing.current = true; setBusy(true);
    try {
      // A repair or retry may have replaced the recorder since the last event.
      const current = (await rpc.call("threadSession", { threadId })).session;
      if (mounted.current && current?.workerThreadId === threadId && current.status === "reviewing" && current.reviewerThreadId && current.reviewerThreadId !== threadId) navigate.toThread(current.reviewerThreadId);
    } catch (cause) { if (mounted.current) toast.error("Could not open the review", { description: cause instanceof Error ? cause.message : String(cause) }); }
    finally { await refresh(); finishing.current = false; setBusy(false); }
  }
  return <UxScope page="thread" view={threadId}><span title={label} className="inline-flex"><Button data-c247-ux-action={action === "task" ? "thread-task" : reviewing ? "thread-review" : "thread-finish"} type="button" size="sm" variant="outline"
    className={threadActionClass(action === "task" ? "task" : failedReview ? "error" : reviewing ? "proposal" : "finish", isCompactViewport)}
    aria-label={label} aria-description={action === "task" ? "Open the linked 247C task dossier" : failedReview ? "Open the failed conversation review" : reviewing ? "Open the chat reviewing this conversation" : "Stop the current response and review the conversation"}
    disabled={action === "finish" && (busy || (reviewing && !reviewThreadId))} onClick={() => { if (action === "task") navigate.toPluginPanel("desk", { subPath: withThread(session.taskId, threadId) }); else if (failedReview) navigate.toPluginPanel("desk", { subPath: taskReviewPath(session.taskId, session.id, threadId) }); else if (reviewing) void openReview(); else if (error) void refresh(); else void finish(); }}>
    <Icon name={action === "task" ? "Target" : failedReview ? "AlertCircle" : reviewing ? reviewThreadId ? "MessageSquare" : "Loading" : "Check"} aria-hidden="true" />{!isCompactViewport && label}
  </Button></span></UxScope>;
}

function ThreadSessionAction(props: PluginThreadHeaderActionProps) {
  return <ThreadSessionControl key={props.threadId} {...props} action="finish" />;
}

function ThreadTaskAction(props: PluginThreadHeaderActionProps) {
  return <ThreadSessionControl key={props.threadId} {...props} action="task" />;
}

function TaskSwitcherOverlay() {
  return <TaskSwitcher dotFor={task => priorityFor(task)?.dot ?? "bg-muted-foreground/40"} updated={date} />;
}

function ThreadProposal({ threadId, isCompactViewport }: PluginThreadHeaderActionProps) {
  const rpc = useUxRpc();
  const [target, setTarget] = useState<{ taskId: string; sessionId: string } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const load = useCallback(() => rpc.call("threadSession", { threadId }), [rpc, threadId]);
  const { data } = useSnapshot(load);
  const session = data?.session;
  return <><UxScope page="thread" view={threadId}>{session?.proposalId && <span title="Review changes in this chat" className="inline-flex"><Button ref={trigger} type="button" size="sm" variant="outline"
    data-c247-ux-action="thread-proposal" aria-label="Proposal" aria-description="Open this session's proposal"
    className={threadActionClass("proposal", isCompactViewport)}
    onClick={() => setTarget({ taskId: session.taskId, sessionId: session.id })}>
    <Icon name="ListTodo" aria-hidden="true" />{!isCompactViewport && "Proposal"}
  </Button></span>}</UxScope>{target && <ThreadProposalDialog {...target} threadId={threadId}
    close={() => setTarget(null)} restoreFocus={() => trigger.current?.focus()} />}</>;
}

function ThreadProposalDialog({ taskId, sessionId, threadId, close, restoreFocus }: { taskId: string; sessionId: string; threadId: string; close: () => void; restoreFocus: () => void }) {
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const load = useCallback(() => rpc.call("detail", { id: taskId, sessionId }), [rpc, taskId, sessionId]);
  const { data: dossier, error, refresh } = useSnapshot(load);
  const [busy, setBusy] = useState(false), [mutationError, setMutationError] = useState<string | null>(null);
  const [discussion, setDiscussion] = useState(false);
  const [decisionSaved, setDecisionSaved] = useState(false);
  const inFlight = useRef(false);
  const proposalId = dossier?.sessions.find(session => session.id === sessionId)?.proposalId;
  const proposal = dossier?.proposals.find(proposal => proposal.id === proposalId);
  useEffect(() => {
    if (decisionSaved && !busy && !error && !mutationError && proposal?.status === "applied") close();
  }, [decisionSaved, busy, error, mutationError, proposal?.status, close]);
  async function action(fn: () => Promise<unknown>): Promise<boolean> {
    if (inFlight.current) return false;
    inFlight.current = true; setBusy(true); setMutationError(null); setDecisionSaved(false);
    try { await fn(); setDecisionSaved(proposal?.status === "pending" || proposal?.status === "approved"); await refresh(); return true; }
    catch (cause) { setMutationError(cause instanceof Error ? cause.message : String(cause)); await refresh(); return false; }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <Dialog open onOpenChange={open => { if (!open && !inFlight.current) close(); }}>
    <DialogContent className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl" hideCloseButton={busy}
      onCloseAutoFocus={event => { event.preventDefault(); restoreFocus(); }}>
      <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
        <DialogTitle className="text-base">Review changes</DialogTitle>
        <DialogDescription className="mt-1 break-words text-sm">{dossier?.task.title ?? "Review the proposed changes from this conversation."}</DialogDescription>
      </div>
      <UxScope page="proposals" view={sessionId} className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
        <ErrorNotice error={mutationError ?? error} retry={busy ? undefined : () => void refresh()} />
        {!dossier && !error && <p role="status" className="text-sm text-muted-foreground">Loading proposal…</p>}
        {dossier && (discussion ? <><Button variant="ghost" size="sm" onClick={() => setDiscussion(false)}><Icon name="ChevronLeft" />Back to proposal</Button>
          <SessionDetails dossier={dossier} initialSessionId={sessionId} discussionId={sessionId} refresh={refresh} showProposals={() => setDiscussion(false)} />
        </> : <SessionProposal dossier={dossier} sessionId={sessionId} busy={busy} action={action} discuss={() => setDiscussion(true)} onLeave={close} />)}
      </UxScope>
      <div className="flex shrink-0 flex-wrap justify-between gap-2 border-t border-border px-5 py-3">
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => { close(); navigate.toPluginPanel("desk", { subPath: taskProposalPath(taskId, sessionId, threadId) }); }}>Open full page<Icon name="ExternalLink" /></Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={close}>{busy ? "Saving…" : "Back to chat"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

function ThreadProposalAction(props: PluginThreadHeaderActionProps) {
  return <ThreadProposal key={props.threadId} {...props} />;
}

function ThreadSource({ threadId, isCompactViewport }: PluginThreadHeaderActionProps) {
  const rpc = useUxRpc();
  const { values } = useSettings();
  const load = useCallback(() => rpc.call("threadSource", { threadId }), [rpc, threadId]);
  const { data, error } = useSnapshot(load);
  const source = data?.source;
  if (error || !source || !sourceUrl(source.url)) return null;
  return <UxScope page="thread" view={threadId}><Button asChild size="sm" variant="outline" className={threadActionClass("neutral", isCompactViewport)}>
    <a data-c247-ux-action="thread-source" href={sourceHref(source.url, values?.slackLinksInBrowser === true)} target="_blank" rel="noopener noreferrer" title={`Primary source · ${source.label}\n${source.url}`} aria-label={`Open primary source: ${source.label}`}>
      <Icon name="ExternalLink" aria-hidden="true" />{!isCompactViewport && "Source"}
    </a>
  </Button></UxScope>;
}

function ThreadSourceAction(props: PluginThreadHeaderActionProps) {
  return <ThreadSource key={props.threadId} {...props} />;
}

function ThreadReportedTime({ threadId, isCompactViewport }: PluginThreadHeaderActionProps) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const load = useCallback(() => rpc.call("threadSession", { threadId }), [rpc, threadId]);
  const { data, error, refresh } = useSnapshot(load);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const opening = useRef(false), mounted = useRef(true);
  const request = useRef<{ date: string; id: string } | null>(null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function openDay() {
    const taskId = data?.session?.taskId;
    if (!taskId || opening.current) return;
    opening.current = true; setBusy(true);
    try {
      // Resolve today at click time, even when the header was loaded before midnight.
      const day = await rpc.call("day", {});
      if (!mounted.current) return;
      if (!day.items.some(item => item.taskId === taskId)) {
        if (request.current?.date !== day.date) request.current = { date: day.date, id: crypto.randomUUID() };
        try { await rpc.call("dayAdd", { date: day.date, taskId, plannedMinutes: 0, requestId: request.current.id }); }
        catch (cause) {
          // Another window may have added the row, or the successful response was lost.
          const current = await rpc.call("day", { date: day.date });
          if (!current.items.some(item => item.taskId === taskId)) throw cause;
        }
      }
      if (mounted.current) navigate.toPluginPanel("desk", { subPath: taskDayPath(day.date, taskId, threadId) });
    } catch (cause) {
      if (mounted.current) toast.error("Could not open today's time", { description: cause instanceof Error ? cause.message : String(cause) });
    } finally {
      opening.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  if (!data?.session || !data.reportedToday) return null;
  const { date, minutes, estimated, timeZone = DAY_TIME_ZONE } = data.reportedToday;
  const value = error ? "unavailable" : formatMinutes(minutes);
  const label = `Reported today: ${value}${!error && estimated ? " (estimate)" : ""}`;
  const title = error ? `Could not refresh reported time: ${error}` : `${label} · ${date} · ${timeZone}${minutes === null ? " · No reported time entered" : ""}`;
  return <UxScope page="thread" view={threadId}><span title={title} className={cn("inline-flex items-center rounded-md border", threadActionTone("time"))}>
    <Button data-c247-ux-action="reported-open" type="button" size="sm" variant="ghost" className={cn(threadActionClass("time"), "h-8 rounded-r-none bg-transparent font-medium")} aria-label={`${label}. Edit reported time`} onClick={() => setEditing(true)}>
      <Icon name="Clock" aria-hidden="true" />{!isCompactViewport && <span>Reported today:</span>}
      <output aria-label={label} className="font-semibold tabular-nums">{value}</output>{!error && estimated && <span>estimate</span>}
    </Button>
    <Button data-c247-ux-action="reported-day" type="button" size="sm" variant="ghost" className={cn(threadActionClass("time"), "h-8 rounded-l-none border-l bg-transparent px-1.5")} disabled={busy} aria-busy={busy} aria-label={`${label}. Open Time`} aria-description="Open today's task row and edit Reported time; add the task if missing" onClick={() => void openDay()}><Icon name="ChevronRight" aria-hidden="true" /></Button>
  </span>{editing && <ReportedEditor taskId={data.session.taskId} threadId={threadId} close={() => setEditing(false)} saved={refresh} />}</UxScope>;
}

function ThreadReportedAction(props: PluginThreadHeaderActionProps) {
  return <ThreadReportedTime key={props.threadId} {...props} />;
}

const uxPages: Record<string, UxPage> = { "": "tasks", tasks: "tasks", proposals: "tasks", reviews: "tasks", search: "search", day: "day", report: "report", updates: "updates", knowledge: "knowledge", ux: "ux", system: "system", automatic: "system", backlog: "system" };

function DeskPage({ subPath }: PluginNavPanelProps) {
  const rpc = useUxRpc(), navigate = useBbNavigate(), { path, threadId } = deskRoute(subPath);
  const load = useCallback(async () => {
    // The day total is a detail of the header. Its failure must not block a page.
    const [settings, day] = await Promise.all([rpc.call("threadProject", {}), rpc.call("day", {}).catch(() => null)]);
    return { settings, day };
  }, [rpc]);
  const { data, error, refresh } = useSnapshot(load), health = useUpdaterHealth();
  const [creating, setCreating] = useState(false);
  if (!data && error) return <ErrorNotice error={error} retry={() => void refresh()} />;
  if (!data) return <p role="status" className="p-6 text-sm text-muted-foreground">Opening 247C…</p>;
  const timeZone = data.settings.timeZone ?? DAY_TIME_ZONE, go = (next: string) => navigate.toPluginPanel("desk", { subPath: withThread(next, threadId) });
  return <UxScope page={uxPages[path.split("/")[0]] ?? "task"} view={subPath} className="h-full min-h-0"><PlanningTimeZone.Provider value={timeZone}>
    <ErrorNotice error={error} retry={() => void refresh()} />
    <NavigationFrame subPath={subPath} today={localDay(new Date(), timeZone)} reported={data.day ? formatMinutes(data.day.totals.reportedMinutes) : undefined} updates={updateStatus(health)} createTask={() => setCreating(true)} goTo={go} returnToThread={threadId ? () => navigate.toThread(threadId) : undefined}>
      <PageContent path={path} threadId={threadId} createTask={() => setCreating(true)} />
    </NavigationFrame>
    {creating && <CreateTaskDialog close={() => setCreating(false)} done={id => { setCreating(false); go(id); }} />}
  </PlanningTimeZone.Provider></UxScope>;
}

function PageContent({ path, threadId, createTask }: { path: string; threadId?: string; createTask: () => void }) {
  const timeZone = usePlanningTimeZone(), navigate = useBbNavigate(), parts = path.split("/");
  // Older links to the separate decision, failure and search pages open the
  // task list, which now shows all three.
  if (["", "tasks", "proposals", "reviews", "search"].includes(path)) return <HomePage createTask={createTask} />;
  if (path === "system") return <SystemPage />;
  if (path === "updates") return <SourcesPage />;
  if (path === "automatic") return <AutomaticWorkPage />;
  if (path === "backlog") return <BacklogPage renderProposal={(dossier, proposal, busy, action) => <ProposalCard dossier={dossier} proposal={proposal} busy={busy} action={action} />} />;
  if (path === "ux") return <UxPageView back={<BackLink onClick={() => navigate.toPluginPanel("desk", { subPath: "system" })}>System</BackLink>} />;
  if (parts[0] === "knowledge") return <KnowledgePage key={path} entryId={parts[1] && decodeURIComponent(parts[1])} />;
  if (parts[0] === "day" || parts[0] === "report") {
    const report = parts[0] === "report", date = (report ? parts[2] : parts[1]) || localDay(new Date(), timeZone);
    if (!dayDateSchema.safeParse(date).success) return <div className="p-6"><ErrorNotice error="The link contains an invalid date." /></div>;
    const { focusTaskId } = deskRoute(path), week = report && parts[1] !== "day";
    return <DayPage key={`${week}:${date}:${focusTaskId ?? ""}`} date={date} week={week} threadId={threadId} focusTaskId={focusTaskId} />;
  }
  if (parts[0] === "new-chat" && parts.length === 2 && /^[A-Za-z0-9_-]{1,120}$/.test(parts[1])) return <TaskPage key={parts[1]} taskId={parts[1]} threadId={threadId} />;
  const sessionRoute = path.match(/^[A-Za-z0-9_-]{1,120}\/session\/([A-Za-z0-9_-]{1,120})(\/proposal)?$/);
  const sessionId = sessionRoute?.[1], showSessionProposal = Boolean(sessionRoute?.[2]);
  const returnTo = path.match(/^[^/]+\/from\/((?:day|report\/(?:day|week))\/\d{4}-\d{2}-\d{2}(?:\/task\/[A-Za-z0-9_-]{1,120})?)$/)?.[1];
  return <TaskPage key={`${parts[0]}:${sessionId ?? ""}:${showSessionProposal}`} taskId={parts[0]} initialSessionId={sessionId} showSessionProposal={showSessionProposal} returnTo={returnTo} threadId={threadId} />;
}

function SidebarPluginLinksOverlay() {
  const rpc = useUxRpc();
  const load = useCallback(() => rpc.call("threadProject", {}), [rpc]);
  const { data } = useSnapshot(load);
  return <SidebarPluginLinks enabled={data?.sidebarPluginLinks === true} accessory={<SidebarCount />} />;
}

function SidebarReported() {
  const rpc = useUxRpc();
  const load = useCallback(() => rpc.call("day", {}), [rpc]);
  const { data, error } = useSnapshot(load);
  if (!data && !error) return null;
  const minutes = Math.round(data?.totals.reportedMinutes ?? 0);
  const value = error ? "—" : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;
  const label = error ? "Reported today: unavailable" : `Reported today: ${value}`;
  const title = error ? `${label} · ${error}` : `${label} · ${data!.date} · ${data!.timeZone}${data!.totals.estimatedReported ? " · Includes estimates" : ""}`;
  return <span className="max-w-9 shrink-0 truncate font-mono text-[10px] tabular-nums text-muted-foreground" title={title} aria-label={label}>{value}</span>;
}

function SidebarCount() {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const load = useCallback(() => rpc.call("list", { history: false }), [rpc]);
  const { data } = useSnapshot(load);
  const pendingLabel = `Waiting for your decision: ${data?.pendingTotal ?? 0}`;
  // The scoped sidebar style reserves room for failure and proposal signals
  // together, without clipping reported time or covering BB’s menu button.
  return <span className="inline-flex w-auto min-w-0 items-center justify-end gap-0.5 whitespace-nowrap leading-4">
    <ReviewFailureBadge />
    <UpdaterHealthBadge />
    {data && data.pendingTotal > 0 && <button type="button" data-c247-proposals-shortcut="" className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full bg-orange-500/20 font-mono text-[9px] font-semibold leading-none tabular-nums text-orange-700 hover:bg-orange-500/35 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-orange-500 dark:text-orange-300" title={`${pendingLabel}. Open Tasks`} aria-label={pendingLabel} onPointerDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); navigate.toPluginPanel("desk", { subPath: "tasks" }); }}>{data.pendingTotal > 9 ? "9+" : data.pendingTotal}</button>}
    {data && data.total > 0 && <span className="min-w-0 truncate font-mono text-[10px] tabular-nums text-muted-foreground" title={`Open tasks: ${data.total}`}>{data.total}</span>}
    <SidebarReported />
  </span>;
}

export default definePluginApp((app) => {
  registerFileEditor(app);
  app.slots.experimental_appOverlay({ id: "patch-window-links", component: PatchWindowLinks });
  app.slots.experimental_appOverlay({ id: "search-shortcut", component: SearchShortcut });
  const reviewActivity = createReviewActivityIndicator();
  app.experimental_icons.register({ name: REVIEW_ACTIVITY_ICON, component: ReviewActivityIcon });
  app.experimental_icons.register({ name: REVIEW_READY_ICON, component: ReviewReadyIcon });
  app.contentScripts.register({ id: "review-activity", mount: reviewActivity.mount });
  app.slots.experimental_appOverlay({ id: "review-activity", component: reviewActivity.Overlay });
  app.slots.experimental_appOverlay({ id: "ux-recording", component: UxRecorder });
  app.slots.settingsSection({ id: "ux-recording", title: "UX recording", component: () => <UxPageView /> });
  app.slots.experimental_appOverlay({ id: "review-failure-notification", component: ReviewFailureNotification });
  app.slots.experimental_appOverlay({ id: "updater-health-notification", component: UpdaterHealthNotification });
  app.contentScripts.register({ id: "sidebar-proposals-shortcut", mount: mountSidebarShortcut });
  app.slots.experimental_appOverlay({ id: "sidebar-plugin-links", component: SidebarPluginLinksOverlay });
  app.slots.experimental_appOverlay({ id: "slack-browser-links", component: SlackBrowserLinks });
  app.slots.navPanel({ id: "desk", title: "247C", icon: "Target", path: "desk", component: DeskPage, experimental_sidebarAccessory: SidebarCount, headerContent: PagePinnedFiles });
  app.slots.experimental_appOverlay({ id: "task-switcher", component: TaskSwitcherOverlay });
  app.commands.register({ id: "switch-task", title: "247C: Switch task", defaultShortcut: { key: "k", mod: true, shift: true }, run: openTaskSwitcher });
  app.slots.experimental_threadHeaderAction({ id: "task", title: "247C task", component: ThreadTaskAction });
  app.slots.experimental_threadHeaderAction({ id: "terminal", title: "247C terminal", component: ThreadTerminalAction });
  app.slots.experimental_threadHeaderAction({ id: "proposal", title: "247C proposal", component: ThreadProposalAction });
  app.slots.experimental_threadHeaderAction({ id: "source", title: "247C primary source", component: ThreadSourceAction });
  app.slots.experimental_threadHeaderAction({ id: "reported", title: "247C reported today", component: ThreadReportedAction });
  app.slots.experimental_threadHeaderAction({ id: "finish-without-time", title: "Finish without time", component: ThreadFinishWithoutTimeAction });
  app.slots.experimental_threadHeaderAction({ id: "session", title: "247C session", component: ThreadSessionAction });
  app.slots.experimental_threadHeaderAction({ id: "pinned-files", title: "Pinned files", component: ThreadPinnedFiles });
});
