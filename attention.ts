import type { AutomationState } from "./automation-contracts.js";
import type { ReviewItem, TaskCard } from "./contracts.js";
import { proposalParts } from "./proposal-parts.js";
import type { ReviewFailures } from "./review-failures-contracts.js";

export const reviewKey = (item: ReviewItem) => `${item.kind}:${item.kind === "source" ? item.candidate.id : item.proposal.id}`;
export const reviewTask = (item: ReviewItem) => item.kind === "source" ? item.candidate.taskId : item.proposal.taskId;
export const reviewTitle = (item: ReviewItem) => item.kind === "source" ? item.candidate.title : item.dossier.task.title;
export const isNewTask = (item: ReviewItem) => item.kind === "source" && !item.candidate.taskId;

// The usual decision after a finished session: every other part was accepted
// automatically, only the minutes still need a person.
export function isTimeOnly(item: ReviewItem) {
  if (item.kind !== "proposal") return false;
  const parts = proposalParts(item.proposal.changes, item.dossier.sessionUpdates[0]?.extraction);
  return parts.length === 1 && parts[0] === "reportedTime";
}

// A task revision can be approved once, so two proposals for one task need a
// deliberate choice. Bulk approval leaves both alone.
export function unambiguous(items: ReviewItem[]) {
  const counts = new Map<string, number>();
  for (const item of items) {
    const id = reviewTask(item);
    if (id && !item.blockedReason) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return items.filter(item => !item.blockedReason && (!reviewTask(item) || counts.get(reviewTask(item)!) === 1));
}

export type Problem = {
  key: string; title: string; message: string; taskId?: string; threadId: string | null;
  action: { kind: "review"; sessionId: string } | { kind: "automation"; id: string; retryable: boolean; dismissible: boolean } | { kind: "schedule" };
};
export type ChatRow = { taskId: string; title: string; threadId: string | null; state: "answered" | "ready" | "working" | "reviewing" };
export type HomeGroups = {
  problems: Problem[]; time: ReviewItem[]; changes: ReviewItem[]; answered: ChatRow[]; working: ChatRow[];
  open: TaskCard[]; waiting: TaskCard[]; notes: Map<string, string>;
};

/** Sort everything the panel knows into one list, most pressing first. Each live
 * task appears once, in the first group that has something to say about it. */
export function homeGroups({ tasks, automation, reviews, failures }: {
  tasks: TaskCard[]; automation?: Pick<AutomationState, "sessions" | "errors">; reviews: ReviewItem[]; failures?: ReviewFailures;
}): HomeGroups {
  const problems: Problem[] = (failures?.failures ?? []).map(failure => ({
    key: `review:${failure.sessionId}`, title: failure.taskTitle, message: failure.error, taskId: failure.taskId, threadId: null,
    action: { kind: "review", sessionId: failure.sessionId },
  }));
  const failedSessions = new Set(failures?.failures.map(failure => failure.sessionId));
  // An error about a proposal belongs next to that proposal, not in a second row.
  const owners = new Map(reviews.flatMap(item => {
    const id = item.kind === "source" ? item.candidate.id : item.dossier.sessionUpdates[0]?.sessionId;
    return id ? [[id, reviewKey(item)] as const] : [];
  }));
  const notes = new Map<string, string>();
  for (const error of automation?.errors ?? []) {
    const owner = owners.get(error.id);
    if (owner) { notes.set(owner, error.message); continue; }
    // Nothing is left to do on a closed task. System keeps these for reference.
    if (error.closed || failedSessions.has(error.id)) continue;
    problems.push({ key: `automation:${error.id}`, title: error.title ?? "Automatic work", message: error.message, taskId: error.taskId, threadId: error.threadId,
      action: error.id.startsWith("waiting:") ? { kind: "schedule" } : { kind: "automation", id: error.id, retryable: error.retryable, dismissible: error.dismissible } });
  }

  const chats: ChatRow[] = (automation?.sessions ?? []).filter(session => session.state !== "blocked").map(({ taskId, title, threadId, state }) => ({
    taskId, title, threadId, state: state === "needs_input" ? "answered" : state === "ready" ? "ready" : state === "working" ? "working" : "reviewing",
  }));
  const automatic = new Set(chats.map(chat => chat.taskId));
  // Conversations started by hand report only that something is running.
  for (const task of tasks) if (task.activeSessionBusy && !automatic.has(task.id))
    chats.push({ taskId: task.id, title: task.title, threadId: task.activeThreadId, state: "working" });
  const order = new Map(tasks.map((task, index) => [task.id, index]));
  const recent = (a: ChatRow, b: ChatRow) => (order.get(a.taskId) ?? tasks.length) - (order.get(b.taskId) ?? tasks.length);
  const answered = chats.filter(chat => chat.state === "answered" || chat.state === "ready").sort(recent);
  const working = chats.filter(chat => chat.state === "working" || chat.state === "reviewing").sort(recent);

  const shown = new Set([...problems.map(problem => problem.taskId), ...chats.map(chat => chat.taskId)]);
  const rest = tasks.filter(task => !shown.has(task.id));
  return {
    problems, answered, working, notes,
    time: reviews.filter(isTimeOnly), changes: reviews.filter(item => !isTimeOnly(item)),
    open: rest.filter(task => task.status === "open").sort((a, b) => rank(a) - rank(b)),
    waiting: rest.filter(task => task.status === "waiting"),
  };
}
// Urgent and important first; the server already returns each group by last update.
function rank({ planning }: TaskCard) {
  if (planning.urgent === null || planning.important === null) return 4;
  return planning.urgent ? planning.important ? 0 : 1 : planning.important ? 2 : 3;
}
