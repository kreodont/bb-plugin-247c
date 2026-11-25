import { afterEach, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { fixture } from "./test-support.js";
import type { SyncCandidate, SyncRun } from "./contracts.js";
import { SourceSyncStore, type SourceCall } from "./source-sync.js";
import { reportsFor, sourceData, startSourceSync } from "./source-sync-test-support.js";
import { AutomaticWork } from "./automatic-work.js";
import { SessionRuntime } from "./runtime.js";
import { DayPlanning } from "./day-planning.js";
import { SourceChatUpdates } from "./source-chat-updates.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
async function setup() { const f = await fixture(); hosts.push(f); return f; }
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });

async function slackData(f: Awaited<ReturnType<typeof fixture>>, run: SyncRun, options: {
  title?: string; channel?: string; workspace?: string; ts?: string; replay?: boolean;
} = {}) {
  const data = await sourceData(f, run);
  const ts = options.ts ?? "1789034000.123456", channel = options.channel ?? "C123REQUESTS";
  const quote = "Please add three stores to estimate E100001. We need it for shipping.";
  const read: SourceCall = { ref: `call:${randomUUID()}`, source: "slack", tool: "slack.slack_read_thread",
    args: { channel_id: channel, message_ts: ts }, output: `Message TS: ${ts}\n${quote}`,
    completed: true, truncated: false, read: true };
  const citation = { callRef: read.ref, source: "slack" as const, messageId: ts,
    url: `https://${options.workspace ?? "example"}.slack.com/archives/${channel}/p${ts.replace(".", "")}`
      + (options.replay ? `?thread_ts=${ts}&cid=${channel}` : ""),
    occurredAt: options.replay ? "2026-09-10T10:00:00Z" : "2026-09-10T10:00:00.123Z",
    quote: options.replay ? "Please add three stores to estimate E100001." : quote };
  const step = options.replay ? "Add three stores to E100001." : "Check E100001 and add three stores.";
  data.input.suggestions = [{ taskId: null, title: options.title ?? "Please add three stores to estimate E100001",
    rationale: "A new support request needs action.", confidence: 0.95,
    facts: [{ kind: "description", text: "Three more stores are needed for shipping.", citations: [citation] },
      { kind: "explicit_next_step", text: step, citations: [citation] }],
    changes: { summary: { value: "Three more stores are needed for E100001.", evidenceRefs: ["fact:0"] },
      nextStep: { value: step, evidenceRefs: ["fact:1"] } } }];
  data.calls.push(read); data.input.reports = reportsFor(data.calls);
  return data;
}

it("keeps one pending request across incremental submissions with changed title, prose and timestamp precision", async () => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run);
  store.submit(run.id, first.input, first.calls, { finalize: false });
  const original = store.pendingCandidates()[0];
  const replay = await slackData(f, run, { title: first.input.suggestions[0].title + "?", replay: true });
  store.submit(run.id, replay.input, replay.calls);
  expect(store.pendingCandidates()).toEqual([original]);
  expect(store.run(run.id)).toMatchObject({ status: "completed", suggestions: 1, duplicates: 1 });
  expect(f.repo.list(true).total).toBe(0);
});

it.each(["pending", "applied", "rejected"] as const)("recognizes a %s request after reload and a new check", async status => {
  const f = await setup(), { run } = await startSourceSync(f);
  let store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run); store.submit(run.id, first.input, first.calls);
  const original = store.pendingCandidates()[0];
  if (status === "applied") store.accept(original.id);
  if (status === "rejected") store.reject(original.id);
  // Existing installations retain their old title/time-dependent fingerprints.
  f.repo.db.prepare("UPDATE source_sync_candidates SET fingerprint=? WHERE id=?").run("legacy-fingerprint", original.id);
  await f.reload(); store = new SourceSyncStore(f.repo);
  const next = (await startSourceSync(f)).run;
  const replay = await slackData(f, next, { title: "Three additional stores for E100001", replay: true });
  store.submit(next.id, replay.input, replay.calls);
  expect(store.candidates()).toHaveLength(1);
  expect(store.candidate(original.id).status).toBe(status);
  expect(store.run(next.id)).toMatchObject({ suggestions: 0, duplicates: 1 });
  expect(f.repo.list(true).total).toBe(status === "applied" ? 1 : 0);
});

it("deduplicates two differently titled requests in the same submission", async () => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run), replay = await slackData(f, run, { title: "Add three stores?", replay: true });
  first.input.suggestions.push(replay.input.suggestions[0]); first.calls.push(...replay.calls);
  store.submit(run.id, first.input, first.calls);
  expect(store.pendingCandidates()).toHaveLength(1);
  expect(store.run(run.id)).toMatchObject({ suggestions: 1, duplicates: 1 });
});

it("does not recover an already saved request as a second proposal", async () => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run); store.submit(run.id, first.input, first.calls);
  const original = store.pendingCandidates()[0], checkpoints = store.checkpoints();
  const replay = await slackData(f, run, { title: "Add three stores?", replay: true });
  store.submit(run.id, replay.input, replay.calls, { supplement: true });
  expect(store.pendingCandidates()).toEqual([original]);
  expect(store.checkpoints()).toEqual(checkpoints);
});

it.each([
  { channel: "C987OTHER" }, { workspace: "other" }, { ts: "1789034100.123456" },
])("keeps distinct Slack requests separate: %j", async difference => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run), other = await slackData(f, run, { title: "Another request", ...difference });
  first.input.suggestions.push(other.input.suggestions[0]); first.calls.push(...other.calls);
  store.submit(run.id, first.input, first.calls);
  for (const candidate of store.pendingCandidates()) store.accept(candidate.id);
  expect(f.repo.list(true).total).toBe(2);
});

it("does not combine separate requests merely because they cite common background", async () => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run), other = await slackData(f, run, { title: "Another request", ts: "1789034100.123456" });
  other.input.suggestions[0].facts.push(first.input.suggestions[0].facts[0]);
  first.input.suggestions.push(other.input.suggestions[0]); first.calls.push(...other.calls);
  store.submit(run.id, first.input, first.calls);
  expect(store.pendingCandidates()).toHaveLength(2);
});

it("still imports edits of a Slack message as updates to its existing task", async () => {
  const f = await setup(), task = await f.create("Shipping request"), store = new SourceSyncStore(f.repo);
  const { run } = await startSourceSync(f), first = await slackData(f, run);
  first.input.suggestions[0].taskId = task.id;
  store.submit(run.id, first.input, first.calls); store.accept(store.pendingCandidates()[0].id);
  const next = (await startSourceSync(f)).run, edit = await slackData(f, next);
  edit.input.suggestions[0].taskId = task.id;
  for (const fact of edit.input.suggestions[0].facts) fact.citations[0].occurredAt = "2026-09-10T11:00:00Z";
  store.submit(next.id, edit.input, edit.calls);
  expect(store.pendingCandidates()).toHaveLength(1);
  expect(store.run(next.id)).toMatchObject({ suggestions: 1, duplicates: 0 });
});

it("opens only one automatic work session for a repeated new Slack request", async () => {
  const f = await setup(), store = new SourceSyncStore(f.repo);
  const settings = { automaticProcessing: true, automaticMaximumWorkers: 2 };
  const runtime = new SessionRuntime(f.bb, f.repo, async () => ({ ...settings, codexReviewer: "gpt-5.6-sol",
    claudeReviewer: "claude-fable-5-1", maximumRepairs: 2, sessionMinutes: 20 }));
  const auto = new AutomaticWork(f.bb, f.repo, runtime, store, new DayPlanning(f.repo), () => settings);
  auto.control();
  const chats = new SourceChatUpdates(f.bb, f.repo, runtime,
    () => ({ projectId: "proj_personal", providerId: "claude-work", model: "claude-opus-5[1m]" }), auto);
  const { run } = await startSourceSync(f), first = await slackData(f, run);
  store.submit(run.id, first.input, first.calls, { finalize: false });
  const replay = await slackData(f, run, { title: "Add three stores?", replay: true });
  store.submit(run.id, replay.input, replay.calls);
  await auto.tick(); await chats.flush(); await auto.tick(); await chats.flush();
  expect(f.repo.list(true).total).toBe(1);
  expect(f.repo.active()).toHaveLength(1);
  expect(store.candidates()).toHaveLength(1);
  expect(store.candidates()[0]).toMatchObject({ status: "applied", chatDelivery: { state: "sent" } });
  expect(f.harness.inspection.sdk.callsTo("threads.spawn")).toHaveLength(2); // analyst and one worker
});

it.each([false, true])("blocks acceptance of a legacy duplicate before creating another task or chat delivery, automatic=%s", async automatic => {
  const f = await setup(), { run } = await startSourceSync(f), store = new SourceSyncStore(f.repo);
  const first = await slackData(f, run); store.submit(run.id, first.input, first.calls);
  const original = store.pendingCandidates()[0];
  const replay = await slackData(f, run, { title: "Add three stores?", replay: true });
  const legacy: SyncCandidate = { ...original, ...replay.input.suggestions[0], id: randomUUID() };
  f.repo.db.prepare("INSERT INTO source_sync_candidates VALUES (?,?,?,?,?,?)")
    .run(legacy.id, run.id, null, "pending", "old-duplicate-key", JSON.stringify(legacy));
  await f.reload(); const restored = new SourceSyncStore(f.repo);
  const accepted = restored.accept(original.id, undefined, automatic);
  const receipts = f.repo.db.prepare("SELECT count(*) AS n FROM application_receipts").get();
  expect(() => restored.accept(legacy.id, undefined, automatic)).toThrow(accepted.task.id);
  expect(f.repo.list(true).total).toBe(1);
  expect(f.repo.db.prepare("SELECT count(*) AS n FROM application_receipts").get()).toEqual(receipts);
  expect(restored.candidate(legacy.id)).toEqual(legacy);
  expect(restored.candidate(legacy.id).chatDelivery).toBeUndefined();
  expect(restored.accept(original.id).task.id).toBe(accepted.task.id);
});
