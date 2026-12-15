import { afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { makeMessageDispatchHookContext, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { fixture } from "./test-support.js";
import { sessionSchema, type Session } from "./contracts.js";
import { automaticWorkGuide } from "./automation-prompts.js";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const hosts: Fixture[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });

async function setup() {
  const f = await fixture(); hosts.push(f);
  const task = await f.create();
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", { ...f.startInput(task.id, task.revision), criteria: [] }));
  await f.idle(session.workerThreadId!, "The requested work is complete.");
  await f.harness.behavior.callRpc("finish", { sessionId: session.id });
  return { f, task, session: f.repo.session(session.id) };
}
function dispatch(f: Fixture, threadId: string) {
  return f.harness.inspection.registrations.hooks["message.dispatch"]!(makeMessageDispatchHookContext({
    thread: f.threads.get(threadId)!, input: { blocks: [{ type: "text", text: "Explain this in more detail.", mentions: [] }] },
  }));
}
async function record(f: Fixture, session: Session) {
  const source = f.repo.transcript(session.id)!.messages.find(m => m.text === "The requested work is complete.")!;
  await f.idle(session.reviewerThreadId!, { rationale: "Record the reported result.", facts: [
    { kind: "progress", text: source.text, citations: [{ messageRef: source.ref, quote: source.text }] },
  ], changes: { status: { value: "done", evidenceRefs: ["fact:0"] } }, knowledge: [] });
  return f.repo.session(session.id);
}

it("continues a recorded chat across reloads without recapturing history, changing proposals or starting more work", async () => {
  const { f, task, session } = await setup();
  const pending = await record(f, session);
  expect(pending.status).toBe("awaiting_approval");
  // A new task revision must not send this finished chat into the active-worker
  // context refresh loop (which cannot update a finished session).
  f.repo.note({ taskId: task.id, revision: task.revision, kind: "progress", text: "A later accepted update.", requestId: randomUUID() });
  const before = f.repo.detail(task.id), transcript = f.repo.transcript(session.id);
  const originalSpawnCount = f.harness.inspection.sdk.callsTo("threads.spawn").length;
  expect(await dispatch(f, session.workerThreadId!)).toEqual({ action: "proceed" });
  f.message(session.workerThreadId!, "user", "Teach me how the handler works.");
  await f.idle(session.workerThreadId!, "The handler processes a request.");
  expect(f.repo.detail(task.id)).toEqual(before);
  expect(f.repo.transcript(session.id)).toEqual(transcript);
  expect(f.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(originalSpawnCount);
  expect(f.harness.inspection.sdk.callsTo("threads.send")).toHaveLength(0);
  await f.reload();
  expect(await dispatch(f, session.workerThreadId!)).toEqual({ action: "proceed" });
  expect(await dispatch(f, session.reviewerThreadId!)).toMatchObject({ action: "reject" });
  expect(f.repo.transcript(session.id)).toEqual(transcript);
});

it("allows continued learning after accepting and archiving a completed task without reopening it", async () => {
  const { f, task, session } = await setup();
  const pending = await record(f, session);
  await f.harness.behavior.callRpc("accept", { proposalId: pending.proposalId!, revision: pending.baseRevision });
  expect(f.repo.kernel.getTask(task.id).status).toBe("done");
  expect(f.threads.get(session.workerThreadId!)!.archivedAt).not.toBeNull();
  f.threads.set(session.workerThreadId!, { ...f.threads.get(session.workerThreadId!)!, archivedAt: null });
  const before = f.repo.detail(task.id);
  expect(await dispatch(f, session.workerThreadId!)).toEqual({ action: "proceed" });
  await f.idle(session.workerThreadId!, "The next lesson.");
  expect(f.repo.detail(task.id)).toEqual(before);
  expect(f.repo.active()).toHaveLength(0);
});

it("replaces automatic-work guidance with the frozen-session boundary for follow-up messages", async () => {
  const { f, task, session } = await setup();
  await record(f, session);
  await f.harness.behavior.setSettings({ automaticProcessing: true, threadInstructions: "x".repeat(1500) });
  const config = await f.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({
    origin: { pluginId: "247c" }, thread: { id: session.workerThreadId!, title: "A renamed chat" },
  }));
  expect(config.instructions).toContain(task.id);
  expect(config.instructions).toContain("The user may continue this same chat");
  expect(config.instructions).toContain("later messages are not added");
  expect(config.instructions).toContain("Earlier automatic-work instructions no longer apply");
  expect(config.instructions).not.toContain(automaticWorkGuide);
  expect(f.harness.inspection.registrations.instructionProvider!({ threadId: session.workerThreadId!, projectId: "proj_personal" })).toContain("[changes.diff]");
  expect(config.instructions!.length).toBeLessThanOrEqual(4096);
  expect(config.tools.map(tool => tool.name)).toContain("c247_read");
  expect(config.tools.map(tool => tool.name)).not.toContain("c247_propose");
});

it.each(["awaiting_approval", "applied", "rejected", "blocked", "completed", "cancelled"] as const)("allows the original conversation with a saved snapshot in %s", async status => {
  const { f, session } = await setup();
  f.repo.saveSession({ ...session, status });
  expect(await dispatch(f, session.workerThreadId!)).toEqual({ action: "proceed" });
  expect(await dispatch(f, session.reviewerThreadId!)).toMatchObject({ action: "reject" });
});

it("keeps capture, review and missing-snapshot recovery protected", async () => {
  const { f, session } = await setup();
  for (const status of ["collecting", "review_starting", "reviewing", "repair_starting"] as const) {
    f.repo.saveSession({ ...session, status });
    expect(await dispatch(f, session.workerThreadId!)).toMatchObject({ action: "reject" });
  }
  f.repo.saveSession({ ...session, status: "blocked" });
  f.repo.db.prepare("DELETE FROM session_transcripts WHERE session_id=?").run(session.id);
  expect(await dispatch(f, session.workerThreadId!)).toMatchObject({ action: "reject" });
});
