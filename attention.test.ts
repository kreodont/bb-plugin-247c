import { expect, it } from "vitest";
import { homeGroups, isTimeOnly, unambiguous } from "./attention.js";
import type { AutomationState } from "./automation-contracts.js";
import type { ReviewItem, TaskCard } from "./contracts.js";

const task = (id: string, extra: Partial<TaskCard> = {}): TaskCard => ({ id, title: `Task ${id}`, status: "open", revision: 1, createdAt: "2026-10-01T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z",
  planning: { urgent: null, important: null, revision: 0 }, summary: null, nextStep: null, pendingCount: 0, activeSession: null, activeSessionBusy: false, activeSessionSince: null, activeThreadId: null, failedReviewId: null, unseen: null, ...extra });
const session = (taskId: string, state: string) => ({ taskId, title: `Task ${taskId}`, threadId: `thr_${taskId}`, sessionId: `ses_${taskId}`, state, note: null });
const error = (id: string, extra: Partial<AutomationState["errors"][number]> = {}): AutomationState["errors"][number] => ({ id, message: `Error ${id}`, retryable: true, threadId: null, closed: false, dismissible: false, ...extra });
function proposal(id: string, taskId: string, options: { minutes?: number; summary?: boolean; blocked?: boolean; sessionId?: string } = {}): ReviewItem {
  const changes = options.summary ? { summary: { value: "New summary", evidenceRefs: ["fact"] } } : null;
  return { kind: "proposal", blockedReason: options.blocked ? "The dossier changed." : null,
    proposal: { id, taskId, baseRevision: 1, changes: changes ?? { summary: { value: null, evidenceRefs: ["kept"] } } },
    dossier: { task: { id: taskId, title: `Task ${taskId}` }, sessionUpdates: [{ proposalId: id, sessionId: options.sessionId ?? `ses_${taskId}`, extraction: { facts: [], knowledge: [], changes, reportedTime: options.minutes ? { minutes: options.minutes } : null } }] } } as unknown as ReviewItem;
}
const ids = (rows: { id?: string; taskId?: string }[]) => rows.map(row => row.id ?? row.taskId);

it("shows every live task once, in the first group that has something to say", () => {
  const tasks = [task("answered"), task("working"), task("broken", { status: "waiting" }), task("ready", { status: "waiting" }), task("quiet"), task("waiting", { status: "waiting" }), task("manual", { activeSession: "ses", activeSessionBusy: true })];
  const groups = homeGroups({ tasks, reviews: [], automation: { sessions: [session("ready", "ready"), session("answered", "needs_input"), session("working", "working"), session("broken", "blocked")], errors: [error("ses_broken", { taskId: "broken", title: "Task broken" })] } });
  expect(ids(groups.problems)).toEqual(["broken"]);
  expect(groups.answered.map(row => [row.taskId, row.state])).toEqual([["answered", "answered"], ["ready", "ready"]]);
  expect(ids(groups.working)).toEqual(["working", "manual"]);
  expect(ids(groups.open)).toEqual(["quiet"]);
  expect(ids(groups.waiting)).toEqual(["waiting"]);
});

it("leaves problems of closed tasks out and reports a failed review only once", () => {
  const groups = homeGroups({ tasks: [task("live")], reviews: [], failures: { total: 1, failures: [{ incidentId: "i", sessionId: "ses_live", taskId: "live", taskTitle: "Task live", failedAt: "2026-10-01T00:00:00Z", error: "Interrupted" }] },
    automation: { sessions: [session("live", "blocked")], errors: [error("ses_live", { taskId: "live" }), error("ses_closed", { taskId: "closed", closed: true }), error("waiting:live", { taskId: "live", retryable: false })] } });
  expect(groups.problems.map(problem => [problem.key, problem.action.kind])).toEqual([["review:ses_live", "review"], ["automation:waiting:live", "schedule"]]);
});

it("separates session time from other decisions and attaches errors to the decision they concern", () => {
  const time = proposal("time", "a", { minutes: 15 }), mixed = proposal("mixed", "b", { minutes: 15, summary: true }), records = proposal("records", "c", { summary: true });
  expect([time, mixed, records].map(isTimeOnly)).toEqual([true, false, false]);
  const groups = homeGroups({ tasks: [task("a"), task("b"), task("c")], reviews: [time, mixed, records], automation: { sessions: [], errors: [error("ses_b", { taskId: "b" })] } });
  expect(groups.time).toEqual([time]); expect(groups.changes).toEqual([mixed, records]);
  expect(groups.problems).toEqual([]); expect([...groups.notes]).toEqual([["proposal:mixed", "Error ses_b"]]);
  // A decision is not the task itself, so the tasks stay in their own list.
  expect(ids(groups.open)).toEqual(["a", "b", "c"]);
});

it("never settles two proposals for one task or a blocked one together", () => {
  const items = [proposal("one", "a", { summary: true }), proposal("two", "a", { summary: true }), proposal("three", "b", { summary: true }), proposal("four", "c", { summary: true, blocked: true }), proposal("five", "d", { summary: true, blocked: true }), proposal("six", "d", { summary: true })];
  expect(unambiguous(items).map(item => item.kind === "proposal" && item.proposal.id)).toEqual(["three", "six"]);
});

it("puts urgent and important tasks first and keeps the rest by last update", () => {
  const planned = (urgent: boolean, important: boolean) => ({ urgent, important, revision: 1 });
  const groups = homeGroups({ reviews: [], tasks: [task("none"), task("later", { planning: planned(false, false) }), task("focus", { planning: planned(true, true) }), task("half", { planning: { urgent: true, important: null, revision: 1 } }), task("plan", { planning: planned(false, true) }), task("delegate", { planning: planned(true, false) })] });
  expect(ids(groups.open)).toEqual(["focus", "delegate", "plan", "later", "none", "half"]);
});
