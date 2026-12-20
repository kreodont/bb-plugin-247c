import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { AutomaticWork } from "./automatic-work.js";
import { sessionSchema, taskCardSchema } from "./contracts.js";
import { DayPlanning } from "./day-planning.js";
import { SessionRuntime } from "./runtime.js";
import { SourceSyncStore } from "./source-sync.js";
import { fixture } from "./test-support.js";
import { WaitingScheduler } from "./waiting-scheduler.js";
import { monthlyCheckAt, scheduledInstant, wallMinute, type WaitingChange } from "./waiting-schedule.js";

type Host = Awaited<ReturnType<typeof fixture>>;
const hosts: Host[] = [];
const zone = "Europe/London";
const defaults = { projectId: "proj_personal", providerId: "codex", model: "gpt-5.6-sol" };
const origin = "2026-04-04T10:00:00Z";
const due = "2026-04-04T11:00:00.000Z";
const set = (instant: string) => vi.setSystemTime(new Date(instant));
afterEach(async () => {
  for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose();
  vi.useRealTimers(); vi.restoreAllMocks();
});

async function setup(monthlyWaitingChecks = false, automaticProcessing = false) {
  vi.useFakeTimers({ toFake: ["Date"] }); set(origin);
  const settings = { monthlyWaitingChecks, timeZone: zone, automaticProcessing, automaticMaximumWorkers: 2, workProvider: defaults.providerId, workModel: defaults.model };
  const f = await fixture({ settings }); hosts.push(f);
  const runtime = new SessionRuntime(f.bb, f.repo, async () => ({ ...settings, maximumRepairs: 1, sessionMinutes: 45, codexReviewer: "model", claudeReviewer: "model" }));
  const automatic = new AutomaticWork(f.bb, f.repo, runtime, new SourceSyncStore(f.repo), new DayPlanning(f.repo), () => settings);
  const scheduler = new WaitingScheduler(f.bb, f.repo, runtime, () => defaults, automatic, () => settings);
  const tick = (signal = new AbortController().signal) => scheduler.tick(signal);
  return { f, scheduler, runtime, settings, tick, automatic };
}
async function wait(f: Host) {
  const task = await f.create("Waiting for confirmation that the requested change was made.");
  return f.repo.status(task.id, "waiting", task.revision);
}
function input(f: Host, taskId: string, change: WaitingChange = { action: "schedule", localTime: "2026-04-04T12:00", timeZone: zone }) {
  return { taskId, revision: f.repo.kernel.getTask(taskId).revision, change, expectedId: f.repo.waitingSchedule(taskId)?.id ?? null, requestId: randomUUID() };
}
function save(f: Host, taskId: string, change?: WaitingChange) {
  return f.harness.behavior.callRpc("updateWaitingSchedule", input(f, taskId, change));
}
const sends = (f: Host) => f.harness.inspection.sdk.callsTo("threads.send");

it("resolves planning wall time including fractional offsets and rejects gaps, folds and normalized dates", () => {
  const now = Date.parse("2026-01-01T00:00Z");
  expect(scheduledInstant("2026-02-01T00:30", "Asia/Kathmandu", now)).toBe("2026-01-31T18:45:00.000Z");
  expect(scheduledInstant("2026-10-25T02:30", zone, now)).toBe("2026-10-25T02:30:00.000Z");
  expect(() => scheduledInstant("2026-03-29T01:30", zone, now)).toThrow(/skip/);
  expect(() => scheduledInstant("2026-10-25T01:30", zone, now)).toThrow(/twice/);
  expect(() => scheduledInstant("2026-02-29T09:00", zone, now)).toThrow(/valid/);
  expect(() => scheduledInstant("2026-01-01T00:00", zone, now)).toThrow(/future/);
  expect(wallMinute(new Date(due), zone)).toBe("2026-04-04T12:00");
});

it.each([
  ["2026-01-31T08:30:00Z", "2026-02-28T09:00:00.000Z"],
  ["2028-01-31T11:30:00Z", "2028-03-01T09:00:00.000Z"],
  ["2026-03-28T08:50:00Z", "2026-04-28T08:00:00.000Z"],
  ["2026-10-31T11:00:00Z", "2026-12-01T09:00:00.000Z"],
  ["2026-12-08T09:01:00Z", "2027-01-09T09:00:00.000Z"],
])("uses a full calendar month and the next local morning after %s", (since, expected) => {
  expect(monthlyCheckAt(since, zone, Date.parse(since))).toBe(expected);
});

it("validates the task, zone, request id and schedule version without invalidating the dossier", async () => {
  const { f } = await setup();
  const task = await f.create();
  await expect(save(f, task.id)).rejects.toThrow(/waiting task/);
  const waiting = f.repo.status(task.id, "waiting", task.revision);
  await expect(save(f, task.id, { action: "schedule", localTime: "2026-04-04T10:30", timeZone: zone })).rejects.toThrow(/future/);
  await expect(save(f, task.id, { action: "schedule", localTime: "2026-04-04T12:00", timeZone: "UTC" })).rejects.toThrow(/zone changed/);
  const request = input(f, task.id);
  const first = await f.harness.behavior.callRpc("updateWaitingSchedule", request);
  expect(first).toMatchObject({ kind: "custom", state: "scheduled", dueAt: due });
  const result = await f.harness.behavior.callRpc("list", { history: false }) as { tasks: unknown[] };
  expect(taskCardSchema.parse(result.tasks[0]).waitingSchedule).toEqual(first);
  expect((await f.detail(task.id)).waitingSchedule).toEqual(first);
  const staleCancel = input(f, task.id, { action: "cancel" });
  const later = await save(f, task.id, { action: "schedule", localTime: "2026-05-12T11:00", timeZone: zone });
  await expect(f.harness.behavior.callRpc("updateWaitingSchedule", staleCancel)).rejects.toThrow(/scheduled check changed/);
  expect(await f.harness.behavior.callRpc("updateWaitingSchedule", request)).toEqual(first);
  expect(f.repo.waitingSchedule(task.id)).toEqual(later);
  expect(f.repo.kernel.getTask(task.id)).toEqual(waiting);
  const stale = input(f, task.id);
  f.repo.kernel.appendFact({ taskId: task.id, kind: "progress", text: "A new detail" });
  await expect(f.harness.behavior.callRpc("updateWaitingSchedule", stale)).rejects.toThrow(/dossier changed/);
  expect(f.repo.waitingSchedule(task.id)).toEqual(later);
});

it("enrolls the current waiting period once, honors overrides and cancellation, and resets only on a real transition", async () => {
  const { f, tick, settings } = await setup(true);
  const task = await wait(f);
  await tick();
  const monthly = f.repo.waitingSchedule(task.id);
  expect(monthly).toMatchObject({ kind: "monthly", dueAt: "2026-05-05T08:00:00.000Z" });
  f.repo.kernel.appendFact({ taskId: task.id, kind: "progress", text: "Still waiting" });
  f.repo.status(task.id, "waiting", f.repo.kernel.getTask(task.id).revision);
  await tick();
  expect(f.repo.waitingSchedule(task.id)).toEqual(monthly);
  const later = await save(f, task.id, { action: "schedule", localTime: "2026-05-20T08:30", timeZone: zone });
  set("2026-05-08T10:00Z"); await tick();
  expect(f.repo.waitingSchedule(task.id)).toEqual(later);
  settings.monthlyWaitingChecks = false; await tick();
  expect(f.repo.waitingSchedule(task.id)).toEqual(later);
  await save(f, task.id, { action: "cancel" });
  settings.monthlyWaitingChecks = true; set("2026-06-08T10:00Z"); await tick();
  expect(f.repo.waitingSchedule(task.id)?.state).toBe("skipped");
  expect(sends(f)).toHaveLength(0);
  const open = f.repo.status(task.id, "open", f.repo.kernel.getTask(task.id).revision);
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
  f.repo.status(task.id, "waiting", open.revision);
  await tick();
  expect(f.repo.waitingSchedule(task.id)).toMatchObject({ kind: "monthly", dueAt: "2026-07-09T08:00:00.000Z" });
  settings.monthlyWaitingChecks = false; await tick();
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
});

it("keeps the original due instant across reload, uses the latest revision and dispatches once even after downtime", async () => {
  const { f, tick } = await setup();
  const task = await wait(f);
  const saved = await save(f, task.id);
  f.repo.classify({ taskId: task.id, revision: 0, urgent: true, important: false });
  const before = f.repo.kernel.getTask(task.id);
  set("2026-04-04T10:59:59.999Z"); await tick();
  expect(f.repo.kernel.getTask(task.id)).toEqual(before);
  expect(sends(f)).toHaveLength(0);
  await f.harness.behavior.setSettings({ timeZone: "America/New_York" });
  set("2026-04-05T19:00Z"); await f.reload();
  expect(f.repo.waitingSchedule(task.id)).toEqual(saved);
  const service = f.harness.behavior.runService("waiting-schedules");
  try { await vi.waitFor(() => expect(f.repo.waitingSchedule(task.id)).toBeUndefined()); }
  finally { service.controller.abort(); await service.done; }
  expect(f.repo.kernel.getTask(task.id)).toMatchObject({ status: "open", revision: before.revision + 1 });
  expect(f.repo.planning(task.id)).toMatchObject({ urgent: true, important: false });
  expect(f.repo.sessions(task.id)).toMatchObject([{ status: "working", mode: "conversation", waitingCheck: true }]);
  expect(sends(f)).toHaveLength(1);
  expect(sends(f)[0][0]).toMatchObject({ mode: "queue-if-active", input: [{ text: expect.stringContaining(task.id) }] });
  const text = JSON.stringify(sends(f)[0][0]);
  expect(text).toContain("read-only"); expect(text).toContain("what is still missing"); expect(text).toContain("c247_read");
  expect(f.repo.db.prepare("SELECT json_extract(payload_json,'$.actor') AS actor FROM kernel_events WHERE task_id=? AND type='task.status-changed' ORDER BY sequence DESC LIMIT 1").get(task.id)).toEqual({ actor: "waiting-schedule" });
  await f.reload();
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
  expect(f.repo.sessions(task.id)).toHaveLength(1);
});

it("reuses the existing ordinary chat, including overlapping ticks, with no unsolicited approval mode", async () => {
  const { f, tick } = await setup();
  const task = await wait(f);
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("openChat", { taskId: task.id, requestId: randomUUID() }));
  await save(f, task.id);
  set(due);
  await Promise.all([tick(), tick(), tick()]); await tick();
  expect(f.threads.size).toBe(1);
  expect(f.repo.session(session.id).automation).toBeUndefined();
  expect(sends(f)).toHaveLength(1);
  expect(sends(f)[0][0]).toMatchObject({ threadId: session.workerThreadId, mode: "queue-if-active" });
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
});

it.each(["open", "done", "archived"] as const)("clears the old scheduled check on an accepted %s proposal", async status => {
  const { f, tick } = await setup();
  const task = await wait(f);
  const fact = f.repo.kernel.appendFact({ taskId: task.id, kind: "decision", text: `Change this task to ${status}.` });
  const proposal = f.repo.kernel.createProposal({ taskId: task.id, baseRevision: f.repo.kernel.getTask(task.id).revision, model: "test",
    output: { rationale: "Status decision", confidence: 1, changes: { status: { value: status, evidenceRefs: [fact.id] } } } });
  await save(f, task.id);
  f.repo.accept(proposal.id, proposal.baseRevision);
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
  f.repo.status(task.id, "waiting", f.repo.kernel.getTask(task.id).revision);
  set(due); await tick();
  expect(f.repo.kernel.getTask(task.id).status).toBe("waiting");
  expect(sends(f)).toHaveLength(0);
});

it("defers while a revision-bound session is active, then starts the check in an ordinary chat", async () => {
  const { f, tick } = await setup();
  const task = await wait(f); await save(f, task.id);
  const session = await f.start(task.id, task.revision);
  set(due); await tick();
  expect(sends(f)).toHaveLength(0); expect(f.repo.kernel.getTask(task.id)).toEqual(task);
  f.repo.saveSession({ ...session, status: "completed" });
  await tick();
  expect(f.repo.kernel.getTask(task.id).status).toBe("open");
  expect(sends(f)).toHaveLength(1);
  expect(sends(f)[0][0]).not.toMatchObject({ threadId: session.workerThreadId });
});

it.each([false, true])("admits four overdue checks two at a time and releases idle slots with automatic mode %s", async enabled => {
  const { f, settings, tick, automatic } = await setup(false, enabled);
  set("2026-01-01T11:00Z");
  const tasks = [];
  for (let i = 0; i < 4; i++) tasks.push(await wait(f));
  set(origin); await tick();
  expect(f.repo.waitingSchedule(tasks[0].id)).toBeUndefined();
  settings.monthlyWaitingChecks = true;
  await f.harness.behavior.callRpc("monthlyWaitingSet", { enabled: true });
  for (const task of tasks) expect(f.repo.waitingSchedule(task.id)).toMatchObject({ kind: "monthly", dueAt: "2026-04-05T08:00:00.000Z" });
  await tick(); expect(sends(f)).toHaveLength(0);
  set("2026-04-05T08:00:00Z"); await tick(); await tick();
  expect(sends(f)).toHaveLength(2);
  expect(JSON.stringify(sends(f)[0][0])).toContain("One month in Waiting");
  expect(f.repo.list().tasks.filter(t => t.status === "waiting")).toHaveLength(2);
  expect(automatic.state().queued).toBe(2);
  for (const session of f.repo.active()) await f.idle(session.workerThreadId!, "Still waiting for the reply.");
  set("2026-04-05T08:01:00Z"); await automatic.tick(); await tick();
  expect(sends(f)).toHaveLength(4);
  expect(automatic.state().queued).toBe(0);
  expect(f.repo.list().tasks.every(t => t.status === "open" && !t.waitingSchedule)).toBe(true);
});

it("keeps an interrupted launch durable and ignores a return to Waiting during async chat preparation", async () => {
  const { f, tick, runtime } = await setup();
  const task = await wait(f); await save(f, task.id);
  const controller = new AbortController();
  const original = runtime.openChat.bind(runtime);
  vi.spyOn(runtime, "openChat").mockImplementationOnce(async (...args) => { controller.abort(); return original(...args); });
  set(due); await tick(controller.signal);
  expect(f.repo.waitingSchedule(task.id)?.state).toBe("opening"); expect(sends(f)).toHaveLength(0);
  vi.mocked(runtime.openChat).mockImplementationOnce(async (...args) => {
    const session = await original(...args);
    f.repo.status(task.id, "waiting", f.repo.kernel.getTask(task.id).revision);
    return session;
  });
  await tick(); await tick();
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined(); expect(sends(f)).toHaveLength(0);
  expect(f.threads.size).toBe(1);
});

it("allows retry after a confirmed launch failure without reopening twice", async () => {
  const { f, tick, runtime, automatic } = await setup();
  const task = await wait(f); await save(f, task.id);
  vi.spyOn(runtime, "openChat").mockRejectedValueOnce(new Error("Cannot connect"));
  set(due); await tick(); await tick();
  const after = f.repo.kernel.getTask(task.id);
  expect(after.status).toBe("open");
  expect(f.repo.waitingSchedule(task.id)?.state).toBe("failed");
  expect(automatic.state().errors).toContainEqual(expect.objectContaining({ taskId: task.id, retryable: false }));
  expect(sends(f)).toHaveLength(0);
  await save(f, task.id, { action: "retry" }); await tick();
  expect(f.repo.kernel.getTask(task.id)).toEqual(after);
  expect(automatic.state().errors).toEqual([]);
  expect(sends(f)).toHaveLength(1);
});

it.each(["accepted", "queued", "unknown"] as const)("reconciles an ambiguous %s send without repeating the message", async outcome => {
  const { f, tick } = await setup();
  const task = await wait(f); await save(f, task.id);
  f.harness.inspection.sdk.stub("threads.send", (args: Parameters<typeof f.bb.sdk.threads.send>[0]) => {
    const block = args.input[0];
    if (outcome === "accepted" && block.type === "text") f.message(args.threadId, "user", block.text);
    if (outcome === "queued") f.queued.set(args.threadId, [{ id: "q", threadId: args.threadId, content: args.input } as NonNullable<ReturnType<typeof f.queued.get>>[number]]);
    throw new Error("Response lost");
  });
  set(due); await tick(); await tick();
  expect(sends(f)).toHaveLength(1);
  if (outcome === "unknown") {
    expect(f.repo.waitingSchedule(task.id)?.state).toBe("uncertain");
    await expect(save(f, task.id, { action: "retry" })).rejects.toThrow(/failed chat/);
    await save(f, task.id, { action: "cancel" });
  }
  expect(f.repo.waitingSchedule(task.id)).toBeUndefined();
});

it("keeps explicit dates while changing the monthly rule and ignores an unknown waiting start", async () => {
  const { f } = await setup();
  const legacy = await f.create();
  f.repo.db.prepare("UPDATE tasks SET status='waiting' WHERE id=?").run(legacy.id);
  const task = await wait(f);
  const firstEditor = input(f, task.id);
  await f.harness.behavior.setSettings({ monthlyWaitingChecks: true });
  expect(f.repo.waitingSchedule(legacy.id)).toBeUndefined();
  expect(f.repo.waitingSchedule(task.id)?.kind).toBe("monthly");
  await f.harness.behavior.callRpc("updateWaitingSchedule", firstEditor);
  await f.harness.behavior.setSettings({ monthlyWaitingChecks: false });
  expect(f.repo.waitingSchedule(task.id)).toMatchObject({ kind: "custom", dueAt: due });
  await save(f, legacy.id);
  expect(f.repo.waitingSchedule(legacy.id)).toMatchObject({ kind: "custom", dueAt: due });
});

it("does not revive a paused task and does not lose its due check", async () => {
  const { f, tick, automatic } = await setup();
  const task = await wait(f); await save(f, task.id);
  f.repo.db.prepare("INSERT INTO automation_state VALUES(?,?)").run(`pause:${task.id}`, JSON.stringify({ until: "2026-04-04" }));
  set(due); await tick();
  expect(f.repo.kernel.getTask(task.id)).toEqual(task);
  expect(sends(f)).toHaveLength(0);
  automatic.manualOpen(task.id); await tick();
  expect(sends(f)).toHaveLength(1);
});

it("atomically recovers the open-chat intent after an interrupted launch and a plugin restart", async () => {
  const { f, tick, runtime } = await setup();
  const task = await wait(f); await save(f, task.id);
  const controller = new AbortController();
  vi.spyOn(runtime, "openChat").mockImplementationOnce(async () => { controller.abort(); throw new Error("Reload"); });
  set(due); await tick(controller.signal);
  const state = f.repo.kernel.getTask(task.id);
  expect(state.status).toBe("open");
  expect(f.repo.waitingSchedule(task.id)?.state).toBe("opening");
  await f.reload();
  const service = f.harness.behavior.runService("waiting-schedules");
  try { await vi.waitFor(() => expect(f.repo.waitingSchedule(task.id)).toBeUndefined()); }
  finally { service.controller.abort(); await service.done; }
  expect(f.repo.kernel.getTask(task.id)).toEqual(state);
  expect(f.threads.size).toBe(1);
  expect(sends(f)).toHaveLength(1);
});

it("confirms delivery after a reload between BB accepting the message and local acknowledgement", async () => {
  const { f, tick } = await setup();
  const task = await wait(f); await save(f, task.id);
  const controller = new AbortController();
  f.harness.inspection.sdk.stub("threads.send", (args: Parameters<typeof f.bb.sdk.threads.send>[0]) => {
    const block = args.input[0];
    if (block.type === "text") f.message(args.threadId, "user", block.text);
    controller.abort();
    return {};
  });
  set(due); await tick(controller.signal);
  expect(f.repo.waitingSchedule(task.id)?.state).toBe("sending");
  await f.reload();
  const old = sends(f).length;
  const service = f.harness.behavior.runService("waiting-schedules");
  try { await vi.waitFor(() => expect(f.repo.waitingSchedule(task.id)).toBeUndefined()); }
  finally { service.controller.abort(); await service.done; }
  expect(sends(f)).toHaveLength(old);
  expect(f.threads.size).toBe(1);
});
