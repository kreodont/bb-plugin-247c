import { useCallback, useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { experimental_FileLink as FileLink, ThreadChat, useBbNavigate, type NewThreadRequest } from "@get-bb/plugin-sdk/app";
import type { Dossier, Session, StartInput } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { CustomerEditor } from "./customer-ui.js";
import { TaskTimeSummary } from "./day-app.js";
import { ACTIVE, BackLink, date, ErrorNotice, Pill, PriorityDot, priorityFor, ProjectThreadComposer, sessionLabel, textareaClass, useSnapshot, useTaskChat } from "./desk-ui.js";
import { withThread } from "./desk-routes.js";
import { PatchChat } from "./file-editor/window-links.js";
import { cn } from "./lib/utils.js";
import { factNames, PriorityButtons, ProposalCard, SyncCandidateCard } from "./proposal-ui.js";
import { reportedTimeReviewWarning } from "./reported-time-review.js";
import { isLiveTask, taskStatusNames } from "./task-status.js";
import { openTaskSwitcher } from "./task-switcher.js";
import { TaskSources } from "./task-sources-ui.js";
import { useUxRpc } from "./ux-app.js";
import { WaitingStatus } from "./waiting-age.js";
import { WaitingScheduleControl } from "./waiting-schedule-ui.js";

type Action = (fn: () => Promise<unknown>) => Promise<boolean>;

/** One conversation with its review: status, recovery actions and the saved
 * dialogue. Also hosts the composer that continues a review or starts a chat
 * with a chosen account and model. */
export function SessionDetails({ dossier, refresh, showProposals, discussionId = null, initialSessionId, composing = false }: { initialSessionId?: string; dossier: Dossier; refresh: () => Promise<void>; showProposals: () => void; discussionId?: string | null; composing?: boolean }) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const [selected, setSelected] = useState<string | null>(initialSessionId ?? null);
  const [starting, setStarting] = useState(composing || Boolean(discussionId));
  const [continuing, setContinuing] = useState<string | null>(discussionId);
  const [reviewer, setReviewer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestId = useRef(crypto.randomUUID());
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const active = dossier.sessions.find((s) => ACTIVE.has(s.status));
  const session = dossier.sessions.find((s) => s.id === selected) ?? active ?? dossier.sessions[0];
  const previous = dossier.sessions.find((s) => s.id === continuing);
  const showComposer = !active && (starting || !session) && (isLiveTask(dossier.task.status) || Boolean(previous));
  async function start(request: NewThreadRequest) {
    setError(null);
    try {
      const result = await rpc.call("start", { taskId: dossier.task.id, revision: dossier.task.revision, criteria: [], requestId: requestId.current, ...(continuing ? { continueSessionId: continuing } : {}), request: request as unknown as StartInput["request"] });
      setSelected(result.id); setStarting(false); setContinuing(null); setReviewer(false); requestId.current = crypto.randomUUID();
      if (mounted.current && result.workerThreadId) navigate.toThread(result.workerThreadId);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); throw cause; }
  }
  async function change(method: "finish" | "retry" | "resume" | "cancel") {
    if (!session || busy) return;
    setBusy(true); setError(null);
    try {
      await rpc.call(method, { sessionId: session.id });
      await refresh();
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); await refresh(); }
    finally { setBusy(false); }
  }
  const threadId = reviewer ? session?.reviewerThreadId : session?.workerThreadId;
  const conversation = session?.mode === "conversation";
  const canResume = conversation && session.status === "blocked" && !session.finishedAt && session.workerThreadId && !session.reviewerThreadId && !session.proposalId && (isLiveTask(dossier.task.status) || session.continuedFrom);
  const canRetry = conversation && session.finishedAt && !dossier.sessions.some((s) => s.continuedFrom === session.id && s.proposalId) && (session.status === "blocked" || session.status === "rejected" || (session.status === "awaiting_approval" && session.baseRevision !== dossier.task.revision));
  const blockingSession = active && active.id !== session?.id && conversation && (session.finishedAt || canResume) ? active : null;
  const blockingNumber = blockingSession ? dossier.sessions.length - dossier.sessions.indexOf(blockingSession) : null;
  const blockingMessage = blockingSession ? ["starting", "working"].includes(blockingSession.status)
    ? `Session ${blockingNumber} is still open. Finish it before using these actions.`
    : `Session ${blockingNumber} is being processed. Wait for it to finish before using these actions.` : undefined;
  const blockingNoticeId = `session-actions-blocked-${session?.id}`;
  return <div className="space-y-4"><ErrorNotice error={error} />
    {showComposer ? <div className="space-y-5">
      <div className="max-w-3xl"><h2 className="text-base font-medium">{previous ? "Discuss the review" : "New chat"}</h2>{previous && <p className="mt-2 text-sm text-muted-foreground">The assistant will already have the previous conversation, review and quotes. Describe what you want to clarify or correct.</p>}<p className="mt-2 text-sm leading-relaxed text-muted-foreground">The assistant will already have the dossier. Keep working for as long as you need, then click Finish session. A separate review reads the dialogue and prepares records and time.</p></div>
      <div className="min-h-80 overflow-hidden rounded-xl border border-border bg-card p-3 md:p-4"><ProjectThreadComposer key={`${dossier.task.id}-${continuing ?? "new"}`} defaultProviderId={previous?.workerProvider} defaultModel={previous?.workerModel} defaultReasoningLevel="medium" defaultPermissionMode="accept-edits" initialPrompt={previous ? "I would like to discuss the review of the previous session. " : ""} placeholder={previous ? "What should we clarify in the review?" : "Where shall we start?"} layout="document" draftKey={`247c-session-${dossier.task.id}-${continuing ?? "new"}`} onSubmit={start} /></div>
    </div> : session ? <>
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Pill attention={ACTIVE.has(session.status) || session.status === "awaiting_approval"}>{sessionLabel(session)}</Pill><span className="text-xs text-muted-foreground">{date(session.createdAt)}</span></div>
          <div className="flex flex-wrap items-center gap-2">
            {conversation && session.finishedAt && !ACTIVE.has(session.status) && <Button size="sm" variant="outline" disabled={busy || Boolean(active)} aria-describedby={blockingSession ? blockingNoticeId : undefined} onClick={() => { setContinuing(session.id); setStarting(true); }}>Discuss review</Button>}
            {canRetry && <Button size="sm" variant="outline" disabled={busy || Boolean(active)} aria-describedby={blockingSession ? blockingNoticeId : undefined} onClick={() => void change("retry")}>Retry review</Button>}
            {canResume && <Button size="sm" variant="outline" disabled={busy || Boolean(active)} aria-describedby={blockingSession ? blockingNoticeId : undefined} onClick={() => void change("resume")}>Resume chat</Button>}
            {ACTIVE.has(session.status) && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change("cancel")}>{conversation ? "Cancel session" : "Stop session"}</Button>}
            {conversation && session.status === "working" && <Button size="sm" disabled={busy} onClick={() => void change("finish")}>{busy ? "Finishing…" : "Finish session"}</Button>}
          </div>
        </div>
        {blockingSession && <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 p-3" role="status"><p id={blockingNoticeId} className="text-sm">{blockingMessage}</p><Button size="sm" variant="outline" disabled={busy} onClick={() => { setSelected(blockingSession.id); setStarting(false); setContinuing(null); setReviewer(false); }}>Go to Session {blockingNumber}</Button></div>}
        <details className="mt-3"><summary className="cursor-pointer text-xs text-muted-foreground">Starting point</summary><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{session.objective}</p></details>
        {!conversation && <details className="mt-3"><summary className="cursor-pointer text-xs text-muted-foreground">Acceptance criteria · {session.criteria.length}</summary><ol className="mt-2 list-inside list-decimal space-y-1 text-sm">{session.criteria.map((c, i) => <li key={i}>{c}</li>)}</ol></details>}
        {conversation && session.status === "working" && <p className="mt-3 text-xs text-muted-foreground">You can keep talking. Finish session stops the current response and starts a review of the conversation.</p>}
        {session.reportedTimeMode === "zero" && <p role="note" className="mt-3 text-sm text-muted-foreground">Finished without time: 0 reported minutes for this session. Existing reported time is unchanged.</p>}
        {conversation && ["collecting", "review_starting", "reviewing"].includes(session.status) && <p className="mt-3 text-sm text-muted-foreground">{session.extractionRepair ? `Refining records from the conversation. Attempt ${session.extractionRepair.attempt} of ${Math.min(2, session.maximumRepairs)}. Its proposals will wait for you on the task page.` : "Saving the conversation outcome. Anything that needs your decision will wait for you on the task page."}</p>}
        {session.error && <div className="mt-4"><ErrorNotice error={session.error} /></div>}
        {session.review && <div className="mt-4 space-y-2 border-t border-border pt-3">{session.review.criteria.map((c) => <div key={c.index} className="flex items-start gap-2 text-sm"><Icon name={c.passed ? "Check" : "AlertCircle"} className={cn("mt-0.5 size-4 shrink-0", c.passed ? "text-primary" : "text-destructive")} /><div><p>{session.criteria[c.index]}</p><p className="mt-1 text-xs leading-relaxed text-muted-foreground">{c.reason}</p></div></div>)}</div>}
        {session.extraction && reportedTimeReviewWarning(session.extraction) && <p role="note" className="mt-3 text-sm text-amber-700 dark:text-amber-300">{reportedTimeReviewWarning(session.extraction)} No minutes were added by this review.</p>}
        {session.status === "completed" && <p className="mt-3 text-sm text-muted-foreground">{session.extraction?.rationale ?? "Conversation saved. No new records to add."}</p>}
        {session.status === "awaiting_approval" && <div className="mt-4 flex flex-wrap items-center gap-3"><p className="text-sm">{conversation ? "Dossier and knowledge records are ready." : "Result verified."}</p><Button size="sm" onClick={showProposals}>Review changes</Button></div>}
      </div>
      <div className="overflow-hidden rounded-xl border border-border"><div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2"><div className="flex items-center gap-1"><Button variant="ghost" size="sm" aria-pressed={!reviewer} onClick={() => setReviewer(false)}>{conversation ? "Conversation" : "Worker"} · {session.workerModel}</Button>{session.reviewerThreadId && <Button variant="ghost" size="sm" aria-pressed={reviewer} onClick={() => setReviewer(true)}>{conversation ? "Review" : "Verification"} · {session.reviewerModel}</Button>}</div>{threadId && <Button variant="ghost" size="sm" onClick={() => navigate.toThread(threadId)}>Open thread <Icon name="ChevronRight" /></Button>}</div>{threadId ? <PatchChat threadId={threadId}><ThreadChat key={threadId} threadId={threadId} variant={!reviewer && session.status === "working" ? "full" : "timeline"} layout="contained" permissionPolicy="inherit" /></PatchChat> : <p className="p-6 text-sm text-muted-foreground">The chat has not been created yet. The reason for starting it will appear here.</p>}</div>
    </> : <p className="text-sm text-muted-foreground">This task has no chats yet.</p>}
  </div>;
}

export function SessionProposal({ dossier, sessionId, onLeave, ...props }: { dossier: Dossier; sessionId: string; onLeave?: () => void } & Pick<ComponentProps<typeof ProposalCard>, "action" | "busy" | "discuss">) {
  const navigate = useBbNavigate();
  const { openingTask, openChat } = useTaskChat();
  const session = dossier.sessions.find(s => s.id === sessionId);
  const proposal = dossier.proposals.find(p => p.id === session?.proposalId);
  const accepted = proposal?.status === "applied";
  const active = dossier.sessions.find(s => ACTIVE.has(s.status));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
  }, [proposal?.id, accepted]);
  return <section aria-label="Session proposal" className="space-y-3">
    <h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-sm font-medium outline-none">{accepted ? "Changes accepted" : "Proposal from this session"}</h2>
    {accepted && <div aria-label="Review decision" role="region" className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-5">
      <p className="text-sm">The reviewed changes are saved. Choose a task to open its chat, or continue this task.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button data-c247-ux-action="task-next" disabled={props.busy || Boolean(openingTask)} onClick={() => { onLeave?.(); openTaskSwitcher(); }}>Choose next task<Icon name="ChevronRight" /></Button>
        <Button data-c247-ux-action="chat-open" variant="outline" disabled={props.busy || Boolean(openingTask) || Boolean(active && active.status !== "working")} onClick={() => void openChat(dossier.task.id, active?.status === "working")}><Icon name="MessageSquare" />{openingTask ? "Opening…" : "Open chat"}</Button>
        <Button data-c247-ux-action="nav-tasks" variant="ghost" disabled={props.busy} onClick={() => { onLeave?.(); navigate.toPluginPanel("desk", { subPath: "tasks" }); }}>All tasks</Button>
      </div>
    </div>}
    {proposal ? accepted ? <details className="rounded-xl border border-border p-4">
      <summary data-c247-ux-action="review-details" className="cursor-pointer text-sm font-medium">Accepted changes</summary>
      <div className="mt-4"><ProposalCard key={proposal.id} proposal={proposal} dossier={dossier} inChat={onLeave ? { leave: onLeave } : undefined} {...props} /></div>
    </details> : <ProposalCard key={proposal.id} proposal={proposal} dossier={dossier} inChat={onLeave ? { leave: onLeave } : undefined} {...props} />
      : <p className="rounded-lg border border-border p-4 text-sm text-muted-foreground">This session has no proposal yet. Its review status is in the chat details.</p>}
  </section>;
}

function Heading({ children, count, action }: { children: ReactNode; count?: number; action?: ReactNode }) {
  return <div className="mb-2 flex min-h-8 items-center justify-between gap-3"><h2 className="text-sm font-medium">{children}{count !== undefined && <span className="ml-2 font-normal tabular-nums text-muted-foreground">{count}</span>}</h2>{action}</div>;
}
/** Long history is built only when someone opens it. */
function Later({ title, children }: { title: string; children: () => ReactNode }) {
  const [seen, setSeen] = useState(false);
  return <details className="rounded-xl border border-border px-4 py-3" onToggle={event => { if (event.currentTarget.open) setSeen(true); }}><summary className="cursor-pointer text-sm text-muted-foreground">{title}</summary>{seen && <div className="mt-3 space-y-3">{children()}</div>}</details>;
}

function TaskActions({ dossier, busy, action, refresh, showDecisions }: { dossier: Dossier; busy: boolean; action: Action; refresh: () => Promise<void>; showDecisions?: () => void }) {
  const rpc = useUxRpc(), { openingTask, openChat } = useTaskChat(), navigate = useBbNavigate();
  const { id, status, revision } = dossier.task, live = isLiveTask(status), waiting = status === "waiting";
  const active = dossier.sessions.find(s => ACTIVE.has(s.status)), working = active?.status === "working";
  const locked = busy || Boolean(openingTask);
  const change = (next: typeof status) => void action(() => rpc.call("status", { taskId: id, status: next, revision }));
  return <section aria-label="Task actions" className="sticky top-0 z-10 -mx-2 flex flex-wrap items-center gap-2 bg-background px-2 py-2">
    <Button data-c247-ux-action={working ? "chat-open" : "chat-new"} size="sm" disabled={locked || Boolean(active && !working)} onClick={() => void openChat(id, Boolean(working))}>
      <Icon name={active && !working ? "Loading" : working ? "MessageSquare" : "Plus"} aria-hidden="true" className={active && !working ? "animate-spin motion-reduce:animate-none" : undefined} />
      {openingTask ? "Opening…" : active && !working ? active.status === "starting" ? "Starting chat…" : "Review in progress" : working ? "Open chat" : "New chat"}
    </Button>
    {active?.status === "reviewing" && active.reviewerThreadId && <Button data-c247-ux-action="thread-review" size="sm" variant="outline" disabled={locked} onClick={() => navigate.toThread(active.reviewerThreadId!)}>Open review</Button>}
    {showDecisions && <Button data-c247-ux-action="task-proposals" size="sm" variant="outline" onClick={showDecisions}>Review changes</Button>}
    {live ? <>
      <span title={active ? "Finish the open chat first" : undefined}><Button size="sm" variant="outline" disabled={busy || Boolean(active)} onClick={() => change("done")}><Icon name="Check" aria-hidden="true" />Complete</Button></span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(waiting ? "open" : "waiting")}>{waiting ? "Resume task" : "Waiting for response"}</Button>
      <WaitingScheduleControl key={id} task={dossier.task} schedule={dossier.waitingSchedule} disabled={busy} refresh={refresh} />
      <Button size="sm" variant="ghost" className="w-8 px-0" aria-label="Archive task" disabled={busy || Boolean(active)} onClick={() => change("archived")}><Icon name="Archive" aria-hidden="true" /></Button>
    </> : <Button size="sm" variant="outline" disabled={busy} onClick={() => change("open")}>Reopen task</Button>}
  </section>;
}

function Standing({ projection }: { projection: Dossier["projection"] }) {
  const block = (title: string, content: ReactNode) => <div><h3 className="mb-1 text-xs text-muted-foreground">{title}</h3><div className="text-sm leading-relaxed">{content}</div></div>;
  const list = (items: string[]) => <ul className="list-disc space-y-1 pl-4">{items.map((item, index) => <li key={index} className="whitespace-pre-wrap break-words">{item}</li>)}</ul>;
  return <section aria-label="Where things stand"><Heading>Where things stand</Heading><div className="space-y-4 rounded-xl border border-border bg-card p-4">
    {projection.summary ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{projection.summary}</p> : <p className="text-sm text-muted-foreground">No accepted summary yet. Open a chat or add a note.</p>}
    {projection.nextStep && block("Next step", <p className="whitespace-pre-wrap break-words">{projection.nextStep}</p>)}
    {projection.openQuestions.length > 0 && block("Open questions", list(projection.openQuestions))}
    {projection.blockers.length > 0 && block("Blockers", list(projection.blockers))}
  </div></section>;
}

const chatStates: Record<Session["status"], string> = { starting: "Starting", working: "Open", collecting: "Being reviewed", review_starting: "Being reviewed", reviewing: "Being reviewed", repair_starting: "Being reviewed", awaiting_approval: "Waiting for your decision", applied: "Finished", completed: "Finished", rejected: "Finished, changes rejected", blocked: "Stopped", cancelled: "Cancelled" };
const CHATS = 3;
function Chats({ dossier, open }: { dossier: Dossier; open: (sessionId: string) => void }) {
  const navigate = useBbNavigate(), [all, setAll] = useState(false);
  const { sessions } = dossier, canCompose = isLiveTask(dossier.task.status) && !sessions.some(s => ACTIVE.has(s.status));
  return <section aria-label="Chats"><Heading count={sessions.length || undefined} action={canCompose && <Button size="sm" variant="ghost" onClick={() => open("new")}>New chat with options</Button>}>Chats</Heading>
    {!sessions.length ? <p className="text-sm text-muted-foreground">No chats yet.</p> : <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{(all ? sessions : sessions.slice(0, CHATS)).map(session => <li key={session.id} aria-label={`Chat from ${date(session.createdAt)}`} className="flex flex-wrap items-start justify-end gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0 flex-[1_1_14rem] text-sm"><p><time dateTime={session.createdAt}>{date(session.createdAt)}</time><span className={cn("ml-2 text-xs", session.status === "blocked" ? "text-destructive" : "text-muted-foreground")}>{chatStates[session.status]}</span></p>
        {(session.error || session.extraction) && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">{session.error ?? session.extraction!.rationale}</p>}</div>
      <div className="flex gap-2"><Button size="sm" variant="ghost" onClick={() => open(session.id)}>Details</Button>{session.workerThreadId && <Button data-c247-ux-action="chat-open" size="sm" variant="ghost" onClick={() => navigate.toThread(session.workerThreadId!)}><Icon name="MessageSquare" aria-hidden="true" />Chat</Button>}</div>
    </li>)}{!all && sessions.length > CHATS && <li className="px-4 py-2"><Button size="sm" variant="ghost" onClick={() => setAll(true)}>Show all {sessions.length}</Button></li>}</ul>}
  </section>;
}

const RECORDS = 5;
function History({ dossier, busy, action, discuss }: { dossier: Dossier; busy: boolean; action: Action; discuss: (sessionId: string) => void }) {
  const rpc = useUxRpc();
  const [all, setAll] = useState(false), [adding, setAdding] = useState(false), [note, setNote] = useState("");
  const [kind, setKind] = useState<Dossier["facts"][number]["kind"]>("description");
  const requestId = useRef(crypto.randomUUID());
  const live = isLiveTask(dossier.task.status), active = dossier.sessions.some(s => ACTIVE.has(s.status));
  const facts = [...dossier.facts].reverse(), past = dossier.proposals.filter(p => !["pending", "approved"].includes(p.status));
  async function addNote(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) return;
    if (await action(() => rpc.call("note", { taskId: dossier.task.id, revision: dossier.task.revision, kind, text: note, requestId: requestId.current }))) { setNote(""); setAdding(false); requestId.current = crypto.randomUUID(); }
  }
  const propose = (fact: Dossier["facts"][number], field: "summary" | "nextStep") => action(() => rpc.call("propose", { taskId: dossier.task.id, revision: dossier.task.revision, requestId: crypto.randomUUID(), draft: { rationale: field === "summary" ? "Use this record as the current task summary." : "Save the explicitly stated next step.", confidence: 1, changes: { [field]: { value: fact.text, evidenceRefs: [fact.id] } } } }));
  return <section aria-label="History"><Heading count={facts.length || undefined} action={live && !adding && <Button data-c247-ux-action="task-note" size="sm" variant="ghost" onClick={() => setAdding(true)}><Icon name="Plus" aria-hidden="true" />Add a note</Button>}>History</Heading>
    <div className="space-y-3">
      {adding && <form className="rounded-xl border border-border bg-card p-4" onSubmit={addNote}><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><label className="text-sm font-medium" htmlFor="new-note">New note</label><select aria-label="Record type" className="rounded-md border border-input bg-transparent px-2 py-1 text-xs" value={kind} onChange={event => setKind(event.target.value as typeof kind)}>{Object.entries(factNames).filter(([key]) => key !== "artifact").map(([key, title]) => <option key={key} value={key}>{title}</option>)}</select></div><textarea id="new-note" autoFocus rows={3} maxLength={12000} className={textareaClass} value={note} onChange={event => setNote(event.target.value)} placeholder="A fact, decision or important detail to keep…" /><div className="mt-3 flex justify-end gap-2"><Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAdding(false)}>Cancel</Button><Button data-c247-ux-action="task-note" size="sm" disabled={busy || !note.trim()} type="submit">Save note</Button></div>{active && <p className="mt-2 text-xs text-muted-foreground">A new note changes the dossier and stops a session using the old context.</p>}</form>}
      {facts.length > 0 && <ol className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">{(all ? facts : facts.slice(0, RECORDS)).map(fact => <li key={fact.id} className="group px-4 py-3">
        <div className="flex min-h-6 flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><span>{factNames[fact.kind]}</span><time dateTime={fact.createdAt}>{date(fact.createdAt)}</time>
          {live && <span className="ml-auto flex gap-1 group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:hover)]:opacity-0"><Button data-c247-ux-action="task-summary" variant="ghost" size="sm" className="h-6 px-2" disabled={busy} onClick={() => void propose(fact, "summary")}>Propose as summary</Button>{["explicit_next_step", "user_instruction"].includes(fact.kind) && <Button data-c247-ux-action="task-next-step" variant="ghost" size="sm" className="h-6 px-2" disabled={busy} onClick={() => void propose(fact, "nextStep")}>Propose as next step</Button>}</span>}</div>
        <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{fact.text}</p>
      </li>)}{!all && facts.length > RECORDS && <li className="px-4 py-2"><Button size="sm" variant="ghost" onClick={() => setAll(true)}>Show all {facts.length}</Button></li>}</ol>}
      {past.length > 0 && <Later title={`Past changes · ${past.length}`}>{() => past.map(p => <ProposalCard discuss={discuss} key={p.id} proposal={p} dossier={dossier} busy={busy} action={action} />)}</Later>}
      {dossier.events.length > 0 && <Later title={`Log · latest ${dossier.events.length} events`}>{() => <ol className="space-y-1">{dossier.events.map(event => <li key={event.id} className="text-xs"><span className="text-muted-foreground">{date(event.createdAt)}</span><span className="ml-2">{event.kind}</span></li>)}</ol>}</Later>}
    </div>
  </section>;
}

function Files({ dossier }: { dossier: Dossier }) {
  if (!dossier.projection.artifacts.length) return null;
  return <section><h2 className="mb-2 text-sm font-medium">Files</h2><ul className="space-y-2">{dossier.projection.artifacts.map(artifact => {
    const path = artifact.uri.startsWith("file:") ? new URL(artifact.uri).pathname : null;
    const source = path === null ? undefined : dossier.sessions.find(s => s.hostId && s.artifacts.some(a => { try { return path === a.path || decodeURIComponent(path) === a.path; } catch { return false; } }));
    return <li key={artifact.uri} className="break-words text-sm">{path !== null && source?.hostId ? <FileLink className="underline decoration-border underline-offset-4 hover:decoration-foreground" target={{ kind: "host", hostId: source.hostId, path: decodeURIComponent(path) }}>{artifact.label}</FileLink> : artifact.label}</li>;
  })}</ul></section>;
}

/** Everything about one task in reading order: what it is, what is waiting for
 * a decision, where it stands, then its chats and history. */
export function TaskPage({ taskId, returnTo, threadId, initialSessionId, showSessionProposal = false }: { taskId: string; returnTo?: string; threadId?: string; initialSessionId?: string; showSessionProposal?: boolean }) {
  const rpc = useUxRpc(), navigate = useBbNavigate();
  const composing = initialSessionId === "new", sessionId = composing ? undefined : initialSessionId;
  const [discussionId, setDiscussionId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false), [mutationError, setMutationError] = useState<string | null>(null);
  const decisions = useRef<HTMLElement>(null);
  const load = useCallback(() => rpc.call("detail", { id: taskId, ...(sessionId ? { sessionId } : {}) }), [rpc, taskId, sessionId]);
  const { data: dossier, error, refresh } = useSnapshot(load);
  const action: Action = async fn => {
    if (busy) return false;
    setBusy(true); setMutationError(null);
    try { await fn(); await refresh(); return true; }
    catch (cause) { setMutationError(cause instanceof Error ? cause.message : String(cause)); await refresh(); return false; }
    finally { setBusy(false); }
  };
  const go = (path: string) => navigate.toPluginPanel("desk", { subPath: withThread(path, threadId) });
  const back = returnTo && <BackLink onClick={() => go(returnTo)}>Back to time</BackLink>;
  if (!dossier || dossier.task.id !== taskId) return <div className="space-y-4 p-4 md:p-6">{back}{error ? <ErrorNotice error={error} retry={() => void refresh()} /> : <p role="status" className="text-sm text-muted-foreground">Opening the task…</p>}</div>;
  const { task, planning } = dossier;
  const pending = dossier.proposals.filter(p => p.status === "pending" || p.status === "approved");
  const sources = dossier.syncUpdates.filter(p => p.status === "pending"), count = pending.length + sources.length;
  const active = dossier.sessions.some(s => ACTIVE.has(s.status));
  const focused = showSessionProposal ? dossier.sessions.find(s => s.id === sessionId) : undefined;
  const shell = (content: ReactNode) => <div className="@container h-full min-h-0 overflow-y-auto"><div className="mx-auto max-w-5xl space-y-5 p-4 md:p-6">{content}</div></div>;
  if (discussionId || composing || sessionId && !showSessionProposal) return shell(<>
    <BackLink onClick={() => discussionId ? setDiscussionId(null) : go(task.id)}>{task.title}</BackLink>
    <ErrorNotice error={mutationError ?? error} retry={() => void refresh()} />
    <SessionDetails key={discussionId ?? initialSessionId} dossier={dossier} refresh={refresh} initialSessionId={discussionId ?? sessionId} discussionId={discussionId} composing={composing} showProposals={() => { setDiscussionId(null); go(task.id); }} />
  </>);
  return shell(<>
    {back}
    <header className="space-y-1">
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">{priorityFor({ planning }) && <PriorityDot task={{ planning }} />}<span>{task.status === "waiting" ? <WaitingStatus since={task.waitingSince} /> : taskStatusNames[task.status]}</span>{dossier.projection.customer && <span>· {dossier.projection.customer}</span>}</p>
      <h1 className="break-words text-xl font-medium leading-snug">{task.title}</h1>
    </header>
    <TaskActions dossier={dossier} busy={busy} action={action} refresh={refresh} showDecisions={count > 0 && !showSessionProposal ? () => decisions.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }) : undefined} />
    <TaskSources key={taskId} links={dossier.sourceLinks} primaryUrl={dossier.primarySource?.url} busy={busy} onPrimary={url => void action(() => rpc.call("setPrimarySource", { taskId, url, revision: dossier.sourceRevision, requestId: crypto.randomUUID() }))} />
    <ErrorNotice error={mutationError ?? error} retry={() => void refresh()} />
    {(count > 0 || showSessionProposal) && <section ref={decisions} aria-label="Waiting for your decision" className="scroll-mt-14 space-y-3">
      {count > 0 && !showSessionProposal && <Heading count={count}>Waiting for your decision</Heading>}
      {showSessionProposal && sessionId && <SessionProposal dossier={dossier} sessionId={sessionId} discuss={setDiscussionId} busy={busy} action={action} />}
      {sources.map(p => <SyncCandidateCard key={p.id} candidate={p} currentTask={{ ...task, activeSession: active ? "active" : null }} action={action} busy={busy} />)}
      {pending.filter(p => p.id !== focused?.proposalId).map(p => <ProposalCard discuss={setDiscussionId} key={p.id} proposal={p} dossier={dossier} busy={busy} action={action} />)}
    </section>}
    <div className="grid gap-6 @3xl:grid-cols-[minmax(0,1fr)_15rem]">
      <div className="min-w-0 space-y-6"><Standing projection={dossier.projection} /><Chats dossier={dossier} open={id => go(`${task.id}/session/${id}`)} /><History dossier={dossier} busy={busy} action={action} discuss={setDiscussionId} /></div>
      <aside aria-label="Task details" className="space-y-6">
        <TaskTimeSummary taskId={taskId} threadId={threadId} initialDate={returnTo?.match(/\d{4}-\d{2}-\d{2}/)?.[0]} />
        <section><h2 className="mb-2 text-sm font-medium">Priority</h2><PriorityButtons planning={planning} disabled={busy} change={(urgent, important) => void action(() => rpc.call("classify", { taskId: task.id, revision: planning.revision, urgent, important }))} /></section>
        <CustomerEditor key={task.id} taskId={task.id} revision={task.revision} value={dossier.projection.customer ?? null} disabled={busy} action={action} />
        <Files dossier={dossier} />
      </aside>
    </div>
  </>);
}
