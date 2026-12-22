import { useEffect, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { Dossier, ReviewDossier, SyncCandidate, TaskCard } from "./contracts.js";
import { Button } from "./components/ui/button.js";
import { Icon } from "./components/ui/icon.js";
import { cn } from "./lib/utils.js";
import { ACTIVE, date, Pill, sourceNames } from "./desk-ui.js";
import { proposalParts, sourceParts } from "./proposal-parts.js";
import { PartReviewNote, partOutcome, usePartSelection } from "./review-parts-ui.js";
import { reviewTime, ReviewTimeSection } from "./review-time-ui.js";
import { statusNeedsStoppedSession, taskStatusNames } from "./task-status.js";
import { useUxRpc } from "./ux-app.js";

export const factNames: Record<Dossier["facts"][number]["kind"], string> = { description: "Context", progress: "Progress", user_instruction: "Instruction", explicit_next_step: "Next step", decision: "Decision", open_question: "Question", artifact: "Artifact", constraint: "Constraint", blocker: "Blocker" };
export const fieldNames = { customer: "Customer", title: "Title", urgent: "Urgency", important: "Importance", status: "Task status", summary: "Summary", nextStep: "Next step", openQuestions: "Open questions", blockers: "Blockers", artifacts: "Artifacts" };
export const axisName = (value: boolean | null) => value === null ? "Not selected" : value ? "Yes" : "No";

export type InitialPriority = { urgent: boolean; important: boolean };

export function ChatUpdateStatus({ delivery }: { delivery?: Pick<NonNullable<SyncCandidate["chatDelivery"]>, "state" | "error"> }) {
  if (!delivery) return null;
  const label = delivery.state === "sent" ? "Update sent to chat" : delivery.state === "queued" ? "Update queued in chat"
    : delivery.state === "pending" ? "Chat update pending · waits for any active review to finish"
    : delivery.state === "sending" ? "Sending update to chat…" : delivery.error ?? "Chat update needs attention";
  return <p role={delivery.error ? "alert" : undefined} className={cn("text-xs", delivery.error ? "text-destructive" : "text-muted-foreground")}>{label}</p>;
}

export function SyncCandidateCard({ candidate, currentTask, action, busy, partSelection, onPartSelection, initialPriority, priorityInHeader = false }: { initialPriority?: InitialPriority; priorityInHeader?: boolean; partSelection?: string[]; onPartSelection?: (parts: string[] | undefined) => void; candidate: SyncCandidate; currentTask?: Pick<TaskCard, "revision" | "status" | "activeSession">; action: (fn: () => Promise<unknown>) => Promise<boolean>; busy: boolean }) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const [localPriority, setLocalPriority] = useState<InitialPriority>();
  const priority = priorityInHeader ? initialPriority : localPriority;
  const priorityInput = priority && !candidate.taskId ? { initialPriority: priority } : {};
  const pending = candidate.status === "pending";
  const stale = Boolean(candidate.taskId && (!currentTask || currentTask.revision !== candidate.baseRevision));
  const selection = usePartSelection(candidate.id, sourceParts(candidate), busy, onPartSelection, partSelection);
  const active = Boolean(currentTask?.activeSession && candidate.changes.status && statusNeedsStoppedSession(currentTask.status, candidate.changes.status.value) && selection.picked.includes("field:status"));
  const decide = (decision: "accept" | "reject") => action(() => selection.all
    ? decision === "accept" ? rpc.call("syncAccept", { candidateId: candidate.id, ...priorityInput }) : rpc.call("syncReject", { candidateId: candidate.id })
    : rpc.call("reviewParts", { kind: "source", id: candidate.id, revision: candidate.baseRevision, decision, parts: selection.picked, requestId: crypto.randomUUID(), ...(decision === "accept" ? priorityInput : {}) }));
  const quotes = [...new Map(candidate.facts.flatMap((f) => f.citations).map((c) => [JSON.stringify([c.source, c.messageId, c.quote]), c])).values()];
  function value(field: string, raw: unknown) {
    if (field === "status" && typeof raw === "string") return taskStatusNames[raw as keyof typeof taskStatusNames];
    if ((field === "urgent" || field === "important") && typeof raw === "boolean") return raw ? "Yes" : "No";
    return <DisplayValue value={raw} />;
  }
  return <article className="overflow-hidden rounded-xl border border-border bg-card">
    <div className="space-y-2 p-4"><div className="flex flex-wrap items-center gap-2"><Pill attention={pending}>{candidate.taskId ? "Task update" : "New task"}</Pill><span className="text-xs text-muted-foreground">{[...new Set(quotes.map((q) => sourceNames[q.source]))].join(" · ")}</span>{!pending && <span className="text-xs text-muted-foreground">{candidate.partReview ? "Reviewed in parts" : candidate.status === "applied" ? "Accepted" : candidate.status === "superseded" ? "Superseded by a new check" : "Rejected"}</span>}</div><h3 className="break-words font-medium">{candidate.title}</h3>{Boolean(candidate.mergeCandidateIds?.length) && <p className="text-xs text-muted-foreground">Includes {candidate.mergeCandidateIds!.length} earlier pending {candidate.mergeCandidateIds!.length === 1 ? "proposal" : "proposals"}. Previous versions are kept in history.</p>}<p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{candidate.rationale}</p></div>
    {pending && !candidate.taskId && !priorityInHeader && <div className="px-4 pb-4"><NewTaskPriority priority={priority} disabled={busy} change={setLocalPriority} /></div>}
    <PartReviewNote review={candidate.partReview} />{pending && selection.bar}
    {!!candidate.actions?.length && <div className="space-y-3 border-t border-border bg-primary/5 p-4">{candidate.actions.map(item => {
      const label = item === "reopen" ? "Reopen task" : "Open chat with update";
      return <div key={item} className="text-sm">{pending ? selection.checkbox(`action:${item}`, label) : label + partOutcome(candidate.partReview, `action:${item}`)}
        <p className="mt-1 text-xs text-muted-foreground">{item === "reopen" ? "Move from Waiting for response to Open after acceptance." : "Send the new source context to the existing work chat, or create one. Runs only after acceptance."}</p></div>;
    })}</div>}
    {candidate.chatDelivery && <div className="space-y-2 p-4"><ChatUpdateStatus delivery={candidate.chatDelivery} />{candidate.chatDelivery.threadId && <Button size="sm" variant="outline" onClick={() => navigate.toThread(candidate.chatDelivery!.threadId!)}>Open update chat</Button>}</div>}
    <div className="divide-y divide-border border-y border-border">{Object.entries(candidate.changes).map(([field, change]) => <div key={field} className="p-4"><div className="mb-2 text-xs font-medium">{pending ? selection.checkbox(`field:${field}`, fieldNames[field as keyof typeof fieldNames]) : fieldNames[field as keyof typeof fieldNames] + partOutcome(candidate.partReview, `field:${field}`)}</div><div className={cn("grid gap-3 text-sm leading-relaxed", candidate.before && "md:grid-cols-2")}>{candidate.before && <div className="rounded-lg bg-muted/40 p-3"><p className="mb-1 text-xs text-muted-foreground">Before</p>{value(field, candidate.before[field as keyof typeof candidate.before])}</div>}<div className="rounded-lg bg-primary/5 p-3"><p className="mb-1 text-xs text-muted-foreground">After</p>{value(field, change?.value)}</div></div></div>)}</div>
    <details className="p-4"><summary className="cursor-pointer text-sm">Facts and quotes · {quotes.length}</summary><ul className="mt-3 space-y-2 text-sm">{candidate.facts.map((fact, i) => (!candidate.recordFactIndexes || candidate.recordFactIndexes.includes(i)) && <li key={i} className="whitespace-pre-wrap">{pending ? selection.checkbox(`fact:${i}`, `Record ${i + 1}: ${fact.text}`) : fact.text + partOutcome(candidate.partReview, `fact:${i}`)}</li>)}</ul><div className="mt-4 space-y-4">{quotes.map((quote, index) => <div key={index} className="border-l-2 border-border pl-3"><a href={quote.url} target="_blank" rel="noopener noreferrer" className="text-xs underline underline-offset-4">{sourceNames[quote.source]} · {date(quote.occurredAt)}</a><blockquote className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">{quote.quote}</blockquote></div>)}</div></details>
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border p-4">{(candidate.taskId ?? candidate.resultTaskId) && <Button size="sm" variant="ghost" onClick={() => navigate.toPluginPanel("desk", { subPath: candidate.taskId ?? candidate.resultTaskId! })}>Open task</Button>}{pending && <>{stale && <div className="w-full"><ProposalRecovery source proposalId={candidate.id} revision={currentTask?.revision ?? candidate.baseRevision ?? 0} parts={selection.picked} all={selection.all} busy={busy} action={action} /></div>}{active && <p className="w-full text-sm text-muted-foreground">Finish the work session before changing the status.</p>}<Button data-c247-ux-action="proposal-reject" variant="ghost" size="sm" disabled={busy || !selection.picked.length} onClick={() => void decide("reject")}>{selection.all ? "Reject update" : `Reject selected parts · ${selection.picked.length}`}</Button><Button data-c247-ux-action="proposal-accept" size="sm" disabled={busy || stale || active || !selection.picked.length} onClick={() => void decide("accept")}>{!candidate.taskId ? selection.all ? "Create task from proposal" : "Create task with selected parts" : selection.all ? "Accept update" : `Accept selected parts · ${selection.picked.length}`}</Button></>}</div>
  </article>;
}

export function DisplayValue({ value }: { value: unknown }) {
  if (value == null || value === "" || (Array.isArray(value) && value.length === 0)) return <span className="text-muted-foreground">Not specified yet</span>;
  if (Array.isArray(value)) return <ul className="space-y-1">{value.map((item, i) => <li key={i}>• {typeof item === "string" ? item : typeof item === "object" && item && "label" in item ? String(item.label) : JSON.stringify(item)}</li>)}</ul>;
  return <span className="whitespace-pre-wrap break-words">{String(value)}</span>;
}

export function ProposalCard({ proposal, dossier, action, busy, discuss, partSelection, onPartSelection, minutesDraft, onMinutesChange, inChat }: {
  minutesDraft?: string; onMinutesChange?: (text: string) => void;
  partSelection?: string[]; onPartSelection?: (parts: string[] | undefined) => void; discuss?: (sessionId: string) => void; inChat?: { leave: () => void }; proposal: Dossier["proposals"][number]; dossier: ReviewDossier; action: (fn: () => Promise<unknown>) => Promise<boolean>; busy: boolean }) {
  const rpc = useUxRpc();
  const navigate = useBbNavigate();
  const update = dossier.sessionUpdates.find((u) => u.proposalId === proposal.id);
  const pending = proposal.status === "pending" || proposal.status === "approved";
  const stale = proposal.baseRevision !== dossier.task.revision;
  const selection = usePartSelection(proposal.id, proposalParts(proposal.changes, update?.extraction), busy || proposal.status === "approved", onPartSelection, partSelection,
    stale ? "Refreshing keeps the selected parts pending. Unchecked parts are discarded from the replacement and preserved in history." : undefined);
  const completing = proposal.changes.status?.value === "done" && selection.picked.includes("field:status");
  const [localDraft, setLocalDraft] = useState<{ id: string; text: string }>();
  const text = onMinutesChange ? minutesDraft : localDraft?.id === proposal.id ? localDraft.text : undefined;
  const time = reviewTime(update, pending ? text : undefined, pending ? selection.picked : undefined);
  const acceptedTime = proposal.partReview?.accepted.includes("reportedTime")
    ? dossier.sessionUpdates.find(u => u.proposalId === proposal.partReview?.acceptedId) : proposal.status === "applied" ? update : undefined;
  const decide = (decision: "accept" | "reject") => {
    if (decision === "accept" && time?.error) return;
    const change = decision === "accept" ? time?.change : undefined;
    return action(() => selection.all
      ? decision === "accept" ? rpc.call("accept", { proposalId: proposal.id, revision: dossier.task.revision, ...change }) : rpc.call("reject", { proposalId: proposal.id })
      : rpc.call("reviewParts", { kind: "proposal", id: proposal.id, revision: dossier.task.revision, decision, parts: selection.picked, requestId: crypto.randomUUID(), ...change }));
  };
  const discussing = dossier.sessions.some((s) => ACTIVE.has(s.status) && s.discussionProposalId === proposal.id);
  const changingStatusDuringWork = Boolean(proposal.changes.status && statusNeedsStoppedSession(dossier.task.status, proposal.changes.status.value)) && selection.picked.includes("field:status") && dossier.sessions.some((s) => ACTIVE.has(s.status));
  const allEvidence = [...dossier.facts.map((f) => ({ ref: f.id, text: f.text })), ...proposal.evidence];
  const used = new Set([...Object.values(proposal.changes).flatMap((change) => change?.evidenceRefs ?? []), ...(update?.extraction.reportedTime?.evidenceRefs ?? [])]);
  return <article className="overflow-hidden rounded-xl border border-border bg-card">
    <div className="border-b border-border p-4"><div className="flex flex-wrap items-center justify-between gap-2"><Pill attention={pending}>{pending ? "Proposal" : proposal.partReview ? "Reviewed in parts" : proposal.status === "applied" ? "Accepted" : proposal.status === "rejected" ? "Rejected" : "Stale"}</Pill><span className="text-xs text-muted-foreground">{date(proposal.createdAt)}</span></div><p className="mt-3 text-sm leading-relaxed">{proposal.rationale}</p></div>
    <PartReviewNote review={proposal.partReview} />{pending && selection.bar}
    <div className="divide-y divide-border">{Object.entries(update ? update.extraction.changes ?? {} : proposal.changes).map(([field, change]) => <div key={field} className="p-4"><h3 aria-label={fieldNames[field as keyof typeof fieldNames]} className="mb-3 text-sm font-medium">{pending ? selection.checkbox(`field:${field}`, fieldNames[field as keyof typeof fieldNames]) : fieldNames[field as keyof typeof fieldNames] + partOutcome(proposal.partReview, `field:${field}`)}</h3><div className="grid gap-4 sm:grid-cols-2"><div><p className="mb-1.5 text-xs text-muted-foreground">Before</p><div className="text-sm leading-relaxed text-muted-foreground"><DisplayValue value={field === "status" ? taskStatusNames[dossier.task.status] : field === "title" ? dossier.task.title : field === "urgent" || field === "important" ? axisName(dossier.planning[field]) : dossier.projection[field as Exclude<keyof typeof fieldNames, "status" | "title" | "urgent" | "important">]} /></div></div><div className="rounded-lg bg-primary/5 p-3"><p className="mb-1.5 text-xs text-primary">Proposed</p><div className="text-sm leading-relaxed"><DisplayValue value={field === "status" ? taskStatusNames[change?.value as keyof typeof taskStatusNames] : field === "urgent" || field === "important" ? axisName(change?.value as boolean | null) : change?.value} /></div></div></div></div>)}</div>
    {update && <div className="space-y-5 border-t border-border p-4">
      {update.omittedReportedTime && <p role="note" className="text-xs text-muted-foreground">Reported time was automatically excluded because {update.omittedReportedTime.reason === "already_reported" ? "this session was already reported" : update.omittedReportedTime.reason === "recorded_in_conversation" ? "time for this work was already entered from the conversation" : "the day total changed after the estimate"}. Your current reported time is preserved.</p>}
      {update.extraction.reportedTime?.minutes === 0 && <section aria-label="Reported time excluded" className="rounded-lg border border-border p-3">
        <h3 className="text-sm font-medium">Reported time: 0 minutes</h3>
        <p className="mt-2 text-sm">{update.extraction.reportedTime.reason}</p>
      </section>}
      {time && <ReviewTimeSection time={time}
        heading={pending ? selection.checkbox("reportedTime", "Reported time") : "Reported time" + partOutcome(proposal.partReview, "reportedTime")}
        acceptedMinutes={acceptedTime?.acceptedReportedMinutes ?? acceptedTime?.extraction.reportedTime?.minutes}
        onChange={pending ? onMinutesChange ?? (text => setLocalDraft({ id: proposal.id, text })) : undefined}
        disabled={busy || stale || discussing || proposal.status === "approved"} />}
      {update.extraction.facts.length > 0 && <section><h3 className="mb-3 text-sm font-medium">Dossier records · {update.extraction.facts.length}</h3><div className="space-y-3">{update.extraction.facts.map((fact, i) => <div key={i} className="rounded-lg bg-muted/30 p-3"><div className="text-xs text-muted-foreground">{pending ? selection.checkbox(`fact:${i}`, `Record ${i + 1}: ${factNames[fact.kind]}`) : factNames[fact.kind] + partOutcome(proposal.partReview, `fact:${i}`)}</div><p className="mt-1 whitespace-pre-wrap break-words text-sm">{fact.text}</p><details className="mt-2"><summary className="cursor-pointer text-xs text-muted-foreground">Conversation quotes</summary>{fact.citations.map((citation, j) => <blockquote key={j} className="mt-2 border-l-2 border-border pl-3 text-sm"><p className="mb-1 text-xs text-muted-foreground">{update.speakers[citation.messageRef] === "user" ? "You" : update.speakers[citation.messageRef] === "assistant" ? "Assistant" : "Context"}</p><p className="whitespace-pre-wrap break-words">{citation.quote}</p>{update.sources[citation.messageRef] && update.sources[citation.messageRef].threadId !== update.threadId && <Button variant="ghost" size="sm" onClick={() => navigate.toThread(update.sources[citation.messageRef].threadId)}>From the previous conversation</Button>}</blockquote>)}</details></div>)}</div></section>}
      {update.extraction.knowledge.length > 0 && <section><h3 className="mb-3 text-sm font-medium">Knowledge to save · {update.extraction.knowledge.length}</h3><div className="space-y-3">{update.extraction.knowledge.map((entry, i) => <article key={i} className="rounded-lg border border-primary/20 bg-primary/5 p-3"><div className="text-sm font-medium">{pending ? selection.checkbox(`knowledge:${i}`, `Knowledge: ${entry.title}`) : entry.title + partOutcome(proposal.partReview, `knowledge:${i}`)}</div><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{entry.body}</p>{entry.tags.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{entry.tags.join(" · ")}</p>}</article>)}</div></section>}
      {update.warnings.map((warning) => <p key={warning} className="text-xs text-muted-foreground">{warning}</p>)}
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => { inChat?.leave(); navigate.toThread(update.threadId); }}>Open source conversation</Button>{discuss && <Button size="sm" variant="outline" disabled={busy || dossier.sessions.some((s) => ACTIVE.has(s.status))} onClick={() => discuss(update.sessionId)}>Discuss review</Button>}</div>
      {pending && <p className="text-xs text-muted-foreground">{completing ? "Accepting the selected parts also marks the task as done." : "Accepting saves only the selected fields, records, knowledge and reported time."}</p>}
    </div>}
    <details className="border-t border-border px-4 py-3"><summary className="cursor-pointer text-xs text-muted-foreground">Supporting evidence · {used.size}</summary><ul className="mt-3 space-y-2">{allEvidence.filter((e) => used.has(e.ref)).map((e) => <li key={e.ref} className="whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-sm leading-relaxed">{e.text}</li>)}</ul><p className="mt-3 break-words text-xs text-muted-foreground">{proposal.model}</p></details>
    {pending && <div className="border-t border-border p-4">{discussing && <p className="mb-3 text-sm text-muted-foreground">A discussion of this review is open. Finish it to receive a revised proposal.</p>}{stale && <ProposalRecovery proposalId={proposal.id} revision={dossier.task.revision} parts={selection.picked} all={selection.all} busy={busy} action={action} />}<div className="flex flex-wrap justify-end gap-2"><Button data-c247-ux-action="proposal-reject" variant="ghost" disabled={busy || !selection.picked.length || (stale && !selection.all)} onClick={() => void decide("reject")}>{selection.all ? "Reject" : `Reject selected parts · ${selection.picked.length}`}</Button><Button data-c247-ux-action="proposal-accept" disabled={busy || stale || discussing || changingStatusDuringWork || Boolean(time?.error) || !selection.picked.length} onClick={() => void decide("accept")}><Icon name="Check" />{!selection.all ? `Accept selected parts · ${selection.picked.length}` : completing ? "Accept and complete task" : proposal.changes.status?.value === "archived" ? "Accept and archive task" : "Accept changes"}</Button></div></div>}
    {proposal.receipt && <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3"><span className="text-xs text-muted-foreground">Accepted {date(proposal.receipt.createdAt)} · revision {proposal.receipt.afterRevision}</span><Button variant="ghost" size="sm" disabled={busy} onClick={() => void action(() => rpc.call("revert", { proposalId: proposal.id }))}>{completing ? "Propose undoing completion and changes" : update ? "Propose undoing dossier fields" : "Propose undo"}</Button>{update && <p className="w-full text-xs text-muted-foreground">Undo preserves historical conversation records, knowledge and accepted reported time. Correct time in the day plan.</p>}</div>}
  </article>;
}

function ProposalRecovery({ source = false, proposalId, revision, parts, all, busy, action }: { source?: boolean; proposalId: string; revision: number; parts: string[]; all: boolean; busy: boolean; action: (fn: () => Promise<unknown>) => Promise<boolean> }) {
  const rpc = useUxRpc();
  const [preview, setPreview] = useState<import("./contracts.js").ProposalRefreshPreview | null>(null);
  const [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const [reviewing, setReviewing] = useState(false), [confirmed, setConfirmed] = useState(false);
  const partsKey = JSON.stringify(parts);
  const requestId = useRef(crypto.randomUUID());
  useEffect(() => { setConfirmed(false); requestId.current = crypto.randomUUID(); }, [proposalId, revision, partsKey]);
  useEffect(() => {
    let live = true;
    setPreview(null); setError(null); setConfirmed(false); setReviewing(false);
    void rpc.call(source ? "sourceProposalRefreshPreview" : "proposalRefreshPreview", { proposalId }).then(value => { if (live) setPreview(value); }).catch(error => { if (live) setError(String(error)); });
    return () => { live = false; };
  }, [rpc, source, proposalId, revision, attempt]);
  async function refresh(reviewed: boolean) {
    if (!preview) return;
    const ok = await action(() => rpc.call(source ? "refreshSourceProposal" : "refreshProposal", { proposalId, revision: preview.revision, parts, reviewed, requestId: requestId.current }));
    if (!ok) setAttempt(value => value + 1);
  }
  return <section aria-label="Update stale proposal" className="mb-4 space-y-3 rounded-lg border border-border p-3">
    <p className="text-sm font-medium">The task changed after this proposal was prepared.</p>
    {error ? <><p className="text-sm text-destructive">{error}</p><Button size="sm" variant="outline" onClick={() => setAttempt(value => value + 1)}>Retry loading current task</Button></>
      : !preview ? <p role="status" className="text-sm text-muted-foreground">Checking the current task…</p>
      : preview.blockedReason ? <p className="text-sm text-muted-foreground">{preview.blockedReason}</p>
      : <><p className="text-sm text-muted-foreground">{preview.reason}</p>
        {preview.safe && all && !reviewing ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void refresh(false)}>Refresh proposal</Button>
          : !reviewing && <Button size="sm" variant="outline" disabled={busy} onClick={() => setReviewing(true)}>{source ? "Refresh proposal" : "Review current task"}</Button>}
        {reviewing && <div className="space-y-3">
          <p className="text-sm">Compare the current task below with the proposed values above. Select the parts to keep using their checkboxes.</p>
          <div className="space-y-3 rounded-lg bg-muted/30 p-3"><h3 className="text-sm font-medium">Current task · revision {preview.revision}</h3>
            <p className="text-sm">{preview.dossier.task.title} · {taskStatusNames[preview.dossier.task.status]}</p>
            <p className="text-sm">Urgent: {axisName(preview.dossier.planning.urgent)} · Important: {axisName(preview.dossier.planning.important)}</p>
            {(["customer", "summary", "nextStep", "openQuestions", "blockers", "artifacts"] as const).map(field => <div key={field}><p className="text-xs text-muted-foreground">{fieldNames[field]}</p><div className="text-sm"><DisplayValue value={preview.dossier.projection[field]} /></div></div>)}
            <h4 className="text-sm font-medium">Context and decisions</h4>
            {preview.dossier.facts.map(fact => <div key={fact.id} className="text-sm"><p className="text-xs text-muted-foreground">{factNames[fact.kind]} · {date(fact.createdAt)}</p><p className="whitespace-pre-wrap break-words">{fact.text}</p></div>)}
          </div>
          {!all && <p className="text-sm">Only the {parts.length} selected parts will remain pending. Unchecked parts will be discarded from this proposal and preserved in its history.</p>}
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />I reviewed the current task and want to keep the selected changes.</label>
          <Button size="sm" variant="outline" disabled={busy || !confirmed || !parts.length} onClick={() => void refresh(true)}>Save updated proposal</Button>
        </div>}
        <p className="text-xs text-muted-foreground">This prepares a replacement for your acceptance. It does not run a model or change the task. The original remains in history.</p>
      </>}
  </section>;
}

const priorityOptions = [
  { color: "Green", label: "Neither urgent nor important", urgent: false, important: false, style: "border-green-500/50 bg-green-500/25 text-green-800 hover:bg-green-500/40 dark:text-green-200" },
  { color: "Yellow", label: "Important, not urgent", urgent: false, important: true, style: "border-yellow-500/50 bg-yellow-500/25 text-yellow-800 hover:bg-yellow-500/40 dark:text-yellow-200" },
  { color: "Orange", label: "Urgent, not important", urgent: true, important: false, style: "border-orange-500/50 bg-orange-500/25 text-orange-800 hover:bg-orange-500/40 dark:text-orange-200" },
  { color: "Red", label: "Urgent and important", urgent: true, important: true, style: "border-red-500/50 bg-red-500/25 text-red-800 hover:bg-red-500/40 dark:text-red-200" },
] as const;

export function PriorityButtons({ planning, disabled, change, redFirst = false }: { planning: Pick<Dossier["planning"], "urgent" | "important">; redFirst?: boolean; disabled: boolean; change: (urgent: boolean, important: boolean) => void }) {
  const selected = priorityOptions.find(option => option.urgent === planning.urgent && option.important === planning.important);
  return <div role="group" aria-label="Priority" aria-busy={disabled} className="flex flex-wrap items-center gap-1.5">
    {(redFirst ? [...priorityOptions].reverse() : priorityOptions).map(option => <span key={option.color} title={option.label}>
      <Button data-c247-ux-action="priority" type="button" variant="outline" className={cn("h-6 w-8 px-0", option.style, selected === option && "ring-2 ring-foreground ring-offset-1 ring-offset-background")}
        aria-label={`${option.color}: ${option.label}`} aria-pressed={selected === option} disabled={disabled}
        onClick={() => { if (selected !== option) change(option.urgent, option.important); }}>
        {selected === option && <Icon name="Check" aria-hidden="true" />}
      </Button>
    </span>)}
    <p className="ml-1 text-xs text-muted-foreground" aria-live="polite">{selected?.label ?? "Not set"}</p>
  </div>;
}

/** A choice made here overrides any priority the proposal suggests. */
export function NewTaskPriority({ priority, disabled, change }: { priority?: InitialPriority; disabled: boolean; change: (value: InitialPriority) => void }) {
  return <PriorityButtons redFirst planning={priority ?? { urgent: null, important: null }} disabled={disabled} change={(urgent, important) => change({ urgent, important })} />;
}
