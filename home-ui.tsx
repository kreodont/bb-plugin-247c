import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { homeGroups, isNewTask, reviewKey, reviewTask, reviewTitle, unambiguous, type ChatRow, type Problem } from "./attention.js";
import type { ReviewItem, TaskCard } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { Input } from "./components/ui/input.js";
import { formatMinutes, localDay } from "./day-contracts.js";
import { usePlanningTimeZone } from "./day-zone.js";
import { date, ErrorNotice, PriorityDot, Row, Section, useSnapshot, useTaskChat } from "./desk-ui.js";
import { taskListShown } from "./task-list-presence.js";
import { taskReviewPath } from "./desk-routes.js";
import { fieldNames, NewTaskPriority, ProposalCard, SyncCandidateCard, type InitialPriority } from "./proposal-ui.js";
import { reviewTime } from "./review-time-ui.js";
import { isLiveTask, taskStatusNames } from "./task-status.js";
import { needsAttention, SourceAlertRow, useUpdaterHealth } from "./updater-health-ui.js";
import { useUxRpc } from "./ux-app.js";
import { WaitingAge } from "./waiting-age.js";
import { WaitingCheckTime, WaitingScheduleControl } from "./waiting-schedule-ui.js";

type Action = (fn: () => Promise<unknown>) => Promise<boolean>;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function ChatButton({ task, busy, opening, openChat, primary = false }: { task: Pick<TaskCard, "id" | "title" | "activeSession">; busy: boolean; opening: boolean; primary?: boolean; openChat: (id: string, existing: boolean) => Promise<void> }) {
  const existing = Boolean(task.activeSession), label = existing ? "Open chat" : "New chat";
  return <Button data-c247-ux-action={existing ? "chat-open" : "chat-new"} size="sm" variant={primary ? "outline" : "ghost"} disabled={busy} aria-label={label}
    aria-description={task.title} onClick={() => void openChat(task.id, existing)}>
    <Icon name={existing ? "MessageSquare" : "Plus"} aria-hidden="true" />{opening ? "Opening…" : primary ? label : "Chat"}
  </Button>;
}

export function TaskRow({ task, refresh, chat }: { task: TaskCard; refresh: () => Promise<void>; chat: ReturnType<typeof useTaskChat> }) {
  const navigate = useBbNavigate();
  const waiting = task.status === "waiting", live = isLiveTask(task.status);
  return <Row label={task.title} marker={<PriorityDot task={task} />} title={task.title} open={() => navigate.toPluginPanel("desk", { subPath: task.id })}
    line={(task.nextStep || task.customer || task.activeSession || task.waitingSchedule?.kind === "custom") && <>
      {task.nextStep && <p className="truncate" title={task.nextStep}>{task.nextStep}</p>}
      <p className="flex flex-wrap gap-x-3 empty:hidden">{task.activeSession && <span>{task.activeSessionSince ? `Chat open since ${date(task.activeSessionSince)}` : "Chat open"}</span>}{task.waitingSchedule?.kind === "custom" && <WaitingCheckTime schedule={task.waitingSchedule} />}{task.customer && <span>{task.customer}</span>}</p>
    </>}
    meta={waiting ? <WaitingAge since={task.waitingSince} /> : live ? undefined : <>{taskStatusNames[task.status]} · <time dateTime={task.updatedAt}>{date(task.updatedAt)}</time></>}
    actions={<>
      {(waiting || task.waitingSchedule) && <WaitingScheduleControl task={task} schedule={task.waitingSchedule} refresh={refresh} compact />}
      <ChatButton task={task} busy={Boolean(chat.openingTask)} opening={chat.openingTask === task.id} openChat={chat.openChat} />
    </>} />;
}

// The chat was put away before Finish. Nothing can be retried and nothing is
// broken, so it only asks to be acknowledged.
const isStopped = ({ action }: Problem) => action.kind === "automation" && !action.retryable && action.dismissible;
function ProblemRow({ problem, task, busy, action, refresh }: { problem: Problem; task?: TaskCard; busy: boolean; action: Action; refresh: () => Promise<void> }) {
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const { action: fix } = problem, quiet = isStopped(problem);
  return <Row label={`${quiet ? "Stopped chat" : "Problem"}: ${problem.title}`} marker={<Icon name={quiet ? "Archive" : "AlertCircle"} aria-hidden="true" className={quiet ? "size-4 text-muted-foreground" : "size-4 text-destructive"} />} title={problem.title}
    open={problem.taskId ? () => navigate.toPluginPanel("desk", { subPath: problem.taskId! }) : undefined}
    line={<p className={quiet ? "line-clamp-2" : "line-clamp-3 whitespace-pre-wrap break-words text-destructive"} title={problem.message}>{problem.message}</p>}
    actions={<>
      {fix.kind === "review" && <><Button size="sm" variant="ghost" onClick={() => navigate.toPluginPanel("desk", { subPath: taskReviewPath(problem.taskId!, fix.sessionId) })}>Details</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => void action(() => rpc.call("retry", { sessionId: fix.sessionId }))}>Retry review</Button></>}
      {fix.kind === "automation" && <>{fix.dismissible && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void action(() => rpc.call("automationDismiss", { id: fix.id }))}>Dismiss</Button>}{problem.threadId && <Button size="sm" variant="outline" onClick={() => navigate.toThread(problem.threadId!)}>Open chat</Button>}{fix.retryable && <Button size="sm" variant="outline" disabled={busy} onClick={() => void action(() => rpc.call("automationRetry", { id: fix.id }))}>Retry</Button>}</>}
      {fix.kind === "schedule" && task && <WaitingScheduleControl task={task} schedule={task.waitingSchedule} refresh={refresh} />}
    </>} />;
}

function ChatStateRow({ chat, task, openChat, busy, opening }: { chat: ChatRow; task?: TaskCard; busy: boolean; opening: boolean; openChat: ReturnType<typeof useTaskChat>["openChat"] }) {
  const navigate = useBbNavigate(), yours = chat.state === "answered" || chat.state === "ready";
  const state = chat.state === "ready" ? "Ready for you to finish" : chat.state === "reviewing" ? "Reviewing the conversation" : null;
  return <Row label={`${yours ? "Answer in chat" : "Working"}: ${chat.title}`} title={chat.title} open={() => navigate.toPluginPanel("desk", { subPath: chat.taskId })}
    marker={yours ? <Icon name="MessageSquare" aria-hidden="true" className="size-4" /> : <span aria-hidden="true" className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />}
    line={(state || task?.nextStep) && <>{state && <p>{state}</p>}{task?.nextStep && <p className="truncate" title={task.nextStep}>{task.nextStep}</p>}</>}
    meta={task?.activeSessionSince && <WaitingAge since={task.activeSessionSince} label="Chat open since" />}
    actions={<ChatButton primary={yours} task={{ id: chat.taskId, title: chat.title, activeSession: "active" }} busy={busy} opening={opening}
      openChat={async (id, existing) => { if (chat.threadId) navigate.toThread(chat.threadId); else await openChat(id, existing); }} />} />;
}

/** Every pending decision, with the full before/after card one click away. */
function useDecisions(items: ReviewItem[], action: Action) {
  const rpc = useUxRpc();
  const [expanded, setExpanded] = useState(new Set<string>());
  const [parts, setParts] = useState<Record<string, string[] | undefined>>({});
  const [minutes, setMinutes] = useState<Record<string, string>>({});
  const [priorities, setPriorities] = useState<Record<string, InitialPriority | undefined>>({});
  const time = (item: ReviewItem) => item.kind === "proposal" ? reviewTime(item.dossier.sessionUpdates[0], minutes[reviewKey(item)], parts[reviewKey(item)]) : undefined;
  const ready = (item: ReviewItem) => !item.blockedReason && parts[reviewKey(item)]?.length !== 0 && !time(item)?.error;
  const single = new Set(unambiguous(items).map(reviewKey));
  return {
    time, ready, bulk: (group: ReviewItem[]) => group.filter(item => ready(item) && single.has(reviewKey(item))),
    isOpen: (item: ReviewItem) => expanded.has(reviewKey(item)),
    toggle: (item: ReviewItem) => setExpanded(previous => { const next = new Set(previous), key = reviewKey(item); next.has(key) ? next.delete(key) : next.add(key); return next; }),
    parts: (item: ReviewItem) => parts[reviewKey(item)], setParts: (item: ReviewItem, value: string[] | undefined) => setParts(previous => ({ ...previous, [reviewKey(item)]: value })),
    minutes: (item: ReviewItem) => minutes[reviewKey(item)], setMinutes: (item: ReviewItem, value: string) => setMinutes(previous => ({ ...previous, [reviewKey(item)]: value })),
    priority: (item: ReviewItem) => priorities[reviewKey(item)], setPriority: (item: ReviewItem, value: InitialPriority) => setPriorities(previous => ({ ...previous, [reviewKey(item)]: value })),
    accept: (group: ReviewItem[]) => action(async () => {
      const result = await rpc.call("acceptInbox", { items: group.map(item => {
        const key = reviewKey(item);
        return { kind: item.kind, id: item.kind === "source" ? item.candidate.id : item.proposal.id, revision: item.kind === "source" ? item.candidate.baseRevision : item.proposal.baseRevision,
          ...time(item)?.change, ...(priorities[key] && isNewTask(item) ? { initialPriority: priorities[key] } : {}), ...(parts[key] ? { parts: parts[key] } : {}) };
      }) });
      if (result.failed.length) throw new Error(result.failed.map(failure => `${reviewTitle(group.find(item => reviewKey(item) === `${failure.kind}:${failure.id}`)!)}: ${failure.message}`).join("\n"));
    }),
  };
}
type Decisions = ReturnType<typeof useDecisions>;

function DecisionDetails({ item, decisions, busy, action }: { item: ReviewItem; decisions: Decisions; busy: boolean; action: Action }) {
  return <div className="border-t border-border bg-background p-3">{item.kind === "source"
    ? <SyncCandidateCard priorityInHeader initialPriority={decisions.priority(item)} candidate={item.candidate} currentTask={item.currentTask ?? undefined} action={action} busy={busy} partSelection={decisions.parts(item)} onPartSelection={value => decisions.setParts(item, value)} />
    : <ProposalCard proposal={item.proposal} dossier={item.dossier} action={action} busy={busy} partSelection={decisions.parts(item)} onPartSelection={value => decisions.setParts(item, value)} minutesDraft={decisions.minutes(item)} onMinutesChange={value => decisions.setMinutes(item, value)} />}</div>;
}
function DetailsToggle({ item, decisions }: { item: ReviewItem; decisions: Decisions }) {
  const open = decisions.isOpen(item), title = reviewTitle(item);
  return <Button data-c247-ux-action="proposal-expand" size="sm" variant="ghost" className="w-8 px-0" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} details: ${title}`} onClick={() => decisions.toggle(item)}><Icon name={open ? "ChevronDown" : "ChevronRight"} aria-hidden="true" /></Button>;
}

function TimeRow({ item, decisions, busy, note, action, only }: { item: ReviewItem; decisions: Decisions; busy: boolean; note?: string; action: Action; only: boolean }) {
  const zone = usePlanningTimeZone(), navigate = useBbNavigate();
  const title = reviewTitle(item), time = decisions.time(item), open = decisions.isOpen(item);
  const day = time?.context.date, taskId = reviewTask(item);
  return <Row label={`Confirm time: ${title}`} marker={<Icon name="Clock" aria-hidden="true" className="size-4" />} title={title} open={taskId ? () => navigate.toPluginPanel("desk", { subPath: taskId }) : undefined}
    line={<>{time && <p className="line-clamp-2">{time.estimate.workSummary ?? time.estimate.reason}</p>}
      {day && day !== localDay(new Date(), zone) && <p>For {new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`))}</p>}
      {(item.blockedReason || note || time?.error) && <p className="text-destructive">{item.blockedReason ?? time?.error ?? note}</p>}</>}
    actions={<>{!open && time && <>
      <label className="flex items-center gap-1.5 text-xs text-muted-foreground"><Input type="number" inputMode="numeric" min={0} step={1} max={time.max} aria-label={`Minutes: ${title}`} className="h-8 w-16 bg-background text-right tabular-nums text-foreground" value={time.value} disabled={busy || Boolean(item.blockedReason)} aria-invalid={Boolean(time.error)} onChange={event => decisions.setMinutes(item, event.target.value)}
        onKeyDown={event => { if (event.key === "Enter" && decisions.ready(item) && !busy) { event.preventDefault(); void decisions.accept([item]); } }} />min</label>
      <Button data-c247-ux-action="proposal-accept" size="sm" variant={only ? "default" : "outline"} disabled={busy || !decisions.ready(item)} onClick={() => void decisions.accept([item])}>Confirm</Button></>}
      <DetailsToggle item={item} decisions={decisions} /></>}>
    {open && <DecisionDetails item={item} decisions={decisions} busy={busy} action={action} />}
  </Row>;
}

function ChangeRow({ item, decisions, busy, note, action }: { item: ReviewItem; decisions: Decisions; busy: boolean; note?: string; action: Action }) {
  const title = reviewTitle(item), open = decisions.isOpen(item), fresh = isNewTask(item), time = decisions.time(item);
  const draft = item.kind === "source" ? item.candidate : item.proposal;
  const changes = item.kind === "proposal" ? item.dossier.sessionUpdates[0]?.extraction.changes ?? draft.changes : draft.changes;
  const fields = [...Object.keys(changes).map(field => fieldNames[field as keyof typeof fieldNames]), ...(time ? ["Reported time"] : [])];
  const picked = decisions.parts(item);
  return <Row label={`${fresh ? "New task" : "Proposed changes"}: ${title}`} marker={<Icon name={fresh ? "Plus" : "ListTodo"} aria-hidden="true" className="size-4" />} title={title} open={() => decisions.toggle(item)}
    line={<><p>{fresh ? "New task" : fields.join(", ") || "New records"}{changes.status ? ` · ${taskStatusNames[changes.status.value]}` : ""}</p>
      {!open && <p className="line-clamp-2">{changes.nextStep?.value ?? draft.rationale}</p>}
      {fresh && <div className="mt-2"><NewTaskPriority priority={decisions.priority(item)} disabled={busy || Boolean(item.blockedReason)} change={value => decisions.setPriority(item, value)} /></div>}
      {!open && time && time.change.sessionMinutes !== undefined && <p>Edited session time · {formatMinutes(time.minutes)}</p>}
      {picked && <p>{plural(picked.length, "part")} selected. Unchecked parts stay pending.</p>}
      {(item.blockedReason || note || time?.error) && <p className="text-destructive">{item.blockedReason ?? time?.error ?? note}</p>}</>}
    actions={<>{!open && <Button data-c247-ux-action="proposal-accept" size="sm" variant="outline" aria-label={`Accept: ${title}`} disabled={busy || !decisions.ready(item)} onClick={() => void decisions.accept([item])}>{fresh ? "Create" : "Accept"}</Button>}<DetailsToggle item={item} decisions={decisions} /></>}>
    {open && <DecisionDetails item={item} decisions={decisions} busy={busy} action={action} />}
  </Row>;
}

/** Names what a group of rows is asking for, and settles all of it at once. */
function GroupLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <li className="flex min-h-9 flex-wrap items-center justify-between gap-3 bg-muted/40 px-4 py-1 text-xs font-medium text-muted-foreground"><h3>{children}</h3>{action}</li>;
}

const CLOSED_PAGE = 30;
function ClosedTasks({ recent, chat }: { recent: number; chat: ReturnType<typeof useTaskChat> }) {
  const [open, setOpen] = useState(false);
  return <details className="group" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded px-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><Icon name="ChevronRight" aria-hidden="true" className="size-4 text-muted-foreground group-open:rotate-90" />Closed{recent > 0 && <span className="font-normal text-muted-foreground">{recent} in the last 24 hours</span>}</summary>
    {open && <ClosedList chat={chat} />}
  </details>;
}
function ClosedList({ chat }: { chat: ReturnType<typeof useTaskChat> }) {
  const rpc = useUxRpc(), [limit, setLimit] = useState(CLOSED_PAGE);
  const load = useCallback(() => rpc.call("list", { history: true }), [rpc]);
  const { data, error, refresh } = useSnapshot(load);
  if (!data) return <div className="mt-2">{error ? <ErrorNotice error={error} retry={() => void refresh()} /> : <p role="status" className="px-1 text-sm text-muted-foreground">Loading closed tasks…</p>}</div>;
  const closed = data.tasks.filter(task => !isLiveTask(task.status));
  if (!closed.length) return <p className="mt-2 px-1 text-sm text-muted-foreground">No closed tasks yet.</p>;
  return <div className="mt-2 space-y-2"><ul aria-label="Closed tasks" className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{closed.slice(0, limit).map(task => <TaskRow key={task.id} task={task} refresh={refresh} chat={chat} />)}</ul>
    {closed.length > limit ? <Button size="sm" variant="ghost" onClick={() => setLimit(limit + CLOSED_PAGE)}>Show more</Button> : data.total > data.tasks.length && <p className="px-1 text-xs text-muted-foreground">Older tasks are available through search.</p>}</div>;
}

const settle = async <T,>(work: Promise<T>) => { try { return { value: await work }; } catch (cause) { return { error: cause instanceof Error ? cause.message : String(cause) }; } };

export function HomePage({ createTask }: { createTask: () => void }) {
  const rpc = useUxRpc(), chat = useTaskChat(), health = useUpdaterHealth();
  const [offset, setOffset] = useState(0), [busy, setBusy] = useState(false), [failure, setFailure] = useState<string | null>(null);
  const locked = useRef(false);
  // The task list is essential. A failure elsewhere is reported in its place
  // and must never hide the tasks.
  const load = useCallback(async () => {
    const [list, inbox, automation, failures] = await Promise.all([rpc.call("list", { history: false }), settle(rpc.call("proposalInbox", { offset })), settle(rpc.call("automationState", {})), settle(rpc.call("reviewFailures", {}))]);
    return { list, inbox, automation, failures };
  }, [rpc, offset]);
  const { data, error, refresh } = useSnapshot(load);
  useEffect(() => taskListShown(), []);
  const inbox = data?.inbox.value;
  useEffect(() => { if (inbox && !inbox.items.length && offset > 0) setOffset(0); }, [inbox, offset]);
  const action: Action = async fn => {
    if (locked.current) return false;
    locked.current = true; setBusy(true); setFailure(null);
    try { await fn(); await refresh(); return true; }
    catch (cause) { setFailure(cause instanceof Error ? cause.message : String(cause)); await refresh(); return false; }
    finally { locked.current = false; setBusy(false); }
  };
  const tasks = data?.list.tasks ?? [], reviews = inbox?.items ?? [];
  const groups = homeGroups({ tasks, reviews, automation: data?.automation.value, failures: data?.failures.value });
  const decisions = useDecisions(reviews, action);
  const byId = new Map(tasks.map(task => [task.id, task]));
  const unavailable = data ? [data.inbox.error && `Pending decisions could not be loaded. ${data.inbox.error}`, data.automation.error && `Automatic work status could not be loaded. ${data.automation.error}`, data.failures.error && `Conversation review status could not be loaded. ${data.failures.error}`].filter(Boolean).join("\n") : null;
  const count = Number(needsAttention(health)) + groups.problems.length + (inbox?.total ?? 0) + groups.answered.length;
  const time = decisions.bulk(groups.time), changes = decisions.bulk(groups.changes);
  const rest = inbox ? inbox.total - offset - inbox.items.length : 0;
  const empty = Boolean(data) && !data!.list.total && !count && !groups.working.length && !unavailable;
  const loud = groups.problems.filter(item => !isStopped(item)), stopped = groups.problems.filter(isStopped);
  const problem = (item: Problem) => <ProblemRow key={item.key} problem={item} task={item.taskId ? byId.get(item.taskId) : undefined} busy={busy} action={action} refresh={refresh} />;
  const closed = inbox?.recentlyAccepted.filter(task => !isLiveTask(task.status)).length ?? 0;
  return <div className="h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
    <h1 className="sr-only">Tasks</h1>
    <ErrorNotice error={failure ?? error} retry={() => { setFailure(null); void refresh(); }} />
    <ErrorNotice error={unavailable || null} retry={() => void refresh()} />
    {!data && !error && <p role="status" className="py-16 text-center text-sm text-muted-foreground">Opening your tasks…</p>}
    {empty ? <><div className="rounded-xl border border-dashed border-border px-6 py-14 text-center"><h2 className="font-medium">No open tasks</h2><p className="mx-auto mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">Requests found in your sources appear here. You can also add a task yourself.</p><Button className="mt-5" size="sm" variant="outline" onClick={createTask}>Add a task</Button></div><ClosedTasks recent={closed} chat={chat} /></> : data && <>
      <NeedsYou count={count} quiet={!unavailable}>
        <SourceAlertRow health={health} />
        {loud.length > 0 && <><GroupLabel>Needs repair</GroupLabel>{loud.map(problem)}</>}
        {groups.time.length > 0 && <GroupLabel action={time.length > 1 && <Button data-c247-ux-action="proposal-accept" size="sm" className="h-7" disabled={busy} onClick={() => void decisions.accept(time)}>Confirm all · {formatMinutes(time.reduce((sum, item) => sum + (decisions.time(item)?.minutes ?? 0), 0))}</Button>}>Confirm time</GroupLabel>}
        {groups.time.map(item => <TimeRow key={reviewKey(item)} only={time.length < 2} item={item} decisions={decisions} busy={busy} note={groups.notes.get(reviewKey(item))} action={action} />)}
        {groups.changes.length > 0 && <GroupLabel action={changes.length > 1 && <Button data-c247-ux-action="proposal-accept" size="sm" className="h-7" disabled={busy} onClick={() => void decisions.accept(changes)}>Accept all · {changes.length}</Button>}>Review changes</GroupLabel>}
        {groups.changes.map(item => <ChangeRow key={reviewKey(item)} item={item} decisions={decisions} busy={busy} note={groups.notes.get(reviewKey(item))} action={action} />)}
        {(rest > 0 || offset > 0) && <GroupLabel action={<span className="flex gap-2">{offset > 0 && <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => setOffset(0)}>Back to the first</Button>}{inbox?.nextOffset != null && <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={() => setOffset(inbox.nextOffset!)}>Show next</Button>}</span>}>{rest > 0 ? `${plural(rest, "more decision")} after these` : "The last pending decisions"}</GroupLabel>}
        {groups.answered.length > 0 && <GroupLabel>Answer in chat</GroupLabel>}
        {groups.answered.map(row => <ChatStateRow key={row.taskId} chat={row} task={byId.get(row.taskId)} busy={Boolean(chat.openingTask)} opening={chat.openingTask === row.taskId} openChat={chat.openChat} />)}
        {stopped.length > 0 && <><GroupLabel>Chats closed before a review</GroupLabel>{stopped.map(problem)}</>}
      </NeedsYou>
      {groups.working.length > 0 && <Section title="Working now" count={groups.working.length}>{groups.working.map(row => <ChatStateRow key={row.taskId} chat={row} task={byId.get(row.taskId)} busy={Boolean(chat.openingTask)} opening={chat.openingTask === row.taskId} openChat={chat.openChat} />)}</Section>}
      {groups.open.length > 0 && <Section title="Open" count={groups.open.length}>{groups.open.map(task => <TaskRow key={task.id} task={task} refresh={refresh} chat={chat} />)}</Section>}
      {groups.waiting.length > 0 && <Section title="Waiting for someone" count={groups.waiting.length}>{groups.waiting.map(task => <TaskRow key={task.id} task={task} refresh={refresh} chat={chat} />)}</Section>}
      {data.list.total > tasks.length && <p className="px-1 text-xs text-muted-foreground">Showing the latest {tasks.length} of {data.list.total} tasks. Search finds the rest.</p>}
      <ClosedTasks recent={closed} chat={chat} />
    </>}
  </div></div>;
}

function NeedsYou({ count, quiet, children }: { count: number; quiet: boolean; children: ReactNode }) {
  return <section aria-label="Needs you">
    <h2 className="mb-2 flex min-h-8 items-center px-1 text-sm font-medium">Needs you{count > 0 && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>}</h2>
    {count > 0 ? <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{children}</ul>
      : quiet && <p className="flex items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground"><Icon name="CircleCheck" aria-hidden="true" className="size-4 text-success" />Nothing needs you right now.</p>}
  </section>;
}
