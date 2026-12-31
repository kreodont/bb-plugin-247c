import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { sessionSchema, type SyncCandidate, type SyncSubmit } from "./contracts.js";
import { SourceChatUpdates } from "./source-chat-updates.js";
import { SourceSyncStore, type SourceCall } from "./source-sync.js";
import { fixture } from "./test-support.js";
import { acceptedMessages, messageKey } from "./source-forward-messages.js";
import { resolveForwardTarget } from "./source-forward-targets.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); vi.restoreAllMocks(); });
const chat = "19:abc_def@unq.gbl.spaces";
const url = (id: string) => `https://teams.microsoft.com/l/message/${encodeURIComponent(chat)}/${id}`;
const targetUrl = "https://app.clickup.com/t/a21bc";

async function setup({ enabled = true, quotes = ["Please test AC_1-304 today.", "Unrelated original work."], waiting = false } = {}) {
  const f = await fixture({ settings: { automaticProcessing: enabled, workProvider: "codex", workModel: "gpt-5.6-sol", automaticMaximumWorkers: 5 } });
  hosts.push(f);
  const from = await f.create("Original confidential instructions");
  const create = (title: string, primarySourceUrl?: string) =>
    f.repo.create({ title, description: "Independent task", primarySourceUrl, requestId: randomUUID() });
  const to = create("AC_1-304 - Scheduled invoices", targetUrl);
  if (waiting) f.repo.status(to.id, "waiting", to.revision);
  const open = async (taskId: string) => sessionSchema.parse(await f.harness.behavior.callRpc("openChat", { taskId, requestId: randomUUID() }));
  const session = await open(from.id);
  const threadId = session.workerThreadId!;
  const store = new SourceSyncStore(f.repo);
  const until = new Date(Date.now() - 1000).toISOString(), since = new Date(Date.now() - 100000).toISOString();
  const calls: SourceCall[] = quotes.map((quote, i) => ({ ref: "read" + i, source: "teams", tool: "read_resource", args: { uri: url("msg" + i) },
    output: JSON.stringify({ chat, body: quote, messageId: "msg" + i }), completed: true, truncated: false, read: true }));
  const input: SyncSubmit = {
    reports: (["teams", "outlook", "clickup"] as const).map(source => ({
      source, status: "partial", detail: "Selected reads", callRefs: source === "teams" ? calls.map(r => r.ref) : [],
      paginationComplete: false, linkedTasksChecked: false, scanned: 0, threadsRead: 0 })),
    suggestions: [{ taskId: from.id, title: from.title, confidence: 0.9, rationale: "Original assessment",
      changes: { summary: { value: "Original incorrect interpretation.", evidenceRefs: ["fact:0"] } },
      facts: quotes.map((quote, i) => ({ kind: "progress", text: "Interpretation " + i,
        citations: [{ callRef: calls[i].ref, source: "teams", messageId: "msg" + i, occurredAt: until, url: url("msg" + i), quote }] })) }],
  };
  store.importResult({ id: randomUUID(), provider: "test", model: "test", startedAt: since, until,
    windows: { teams: { since }, outlook: { since }, clickup: { since } }, taskRevisions: { [from.id]: from.revision },
    input, provenance: { path: "test", sha256: "a".repeat(64) } }, calls);
  const id = store.pendingCandidates()[0].id;
  store.accept(id, undefined, true);
  const updates = new SourceChatUpdates(f.bb, f.repo, { openChat: ({ taskId }) => open(taskId) },
    () => ({ projectId: "proj_personal", providerId: "codex", model: "gpt-5.6-sol" }), { allow: () => true, opened: () => {} });
  await updates.flush();
  const original = store.candidate(id);
  expect(original.chatDelivery).toMatchObject({ threadId, state: "sent" });
  const invoke = async (fields: object, caller = threadId) => JSON.parse(String(await f.harness.behavior.callAgentTool(
    "c247_forward_update", { updateId: id, ...fields }, { threadId: caller })));
  const form = async () => {
    await vi.waitFor(() => expect(f.harness.inspection.pendingInteractions).toHaveLength(1));
    return f.harness.inspection.pendingInteractions[0];
  };
  return { f, from, to, create, open, session, threadId, store, original, invoke, form };
}

it("forwards only saved quotes to the existing worker, retaining both histories and all task fields", async () => {
  const { f, from, to, open, threadId, store, original, invoke } = await setup();
  const worker = await open(to.id);
  const prior = f.repo.kernel.getDossier(to.id);
  const before = f.repo.kernel.getDossier(from.id);
  const send = vi.fn<typeof f.bb.sdk.threads.send>().mockResolvedValue({} as never);
  f.harness.sdk.stub("threads.send", send);
  const config = await f.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({
    thread: { id: threadId }, origin: { pluginId: "247c" } }));
  expect(config.tools.map(t => t.name)).toContain("c247_forward_update");
  expect(config.tools.map(t => t.name)).not.toContain("c247_tasks");
  expect(original.chatDelivery?.message).toContain('"ref":"m1"');
  const preview = await invoke({});
  expect(preview.messages.map((m: { ref: string }) => m.ref)).toEqual(["m1", "m2"]);
  expect(JSON.stringify(preview)).not.toContain(to.title);
  const result = await invoke({ messages: ["m1"] });
  expect(result).toMatchObject({ status: "recorded", taskId: to.id });
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(send.mock.calls[0][0].threadId).toBe(worker.workerThreadId);
  const body = JSON.stringify(send.mock.calls[0][0].input);
  expect(body).toContain("Please test AC_1-304 today.");
  for (const text of ["Unrelated original", "Original incorrect", "Interpretation 0", "Original confidential"]) expect(body).not.toContain(text);
  const forwarded = store.candidate(result.updateId);
  expect(forwarded).toMatchObject({ status: "applied", runId: original.runId, changes: {},
    forwardedFrom: { taskId: from.id, updateId: original.id, authorization: "matched", messages: ["m1"] } });
  expect(forwarded.facts[0].citations).toEqual(original.facts[0].citations);
  expect(forwarded.facts).toHaveLength(1);
  expect(store.candidate(original.id)).toEqual(original);
  expect(f.repo.kernel.getDossier(from.id)).toEqual(before);
  const current = f.repo.kernel.getDossier(to.id);
  expect(current.task.status).toBe(prior.task.status);
  expect(current.projection).toEqual({ ...prior.projection, updatedAt: current.projection.updatedAt });
  expect(current.facts).toHaveLength(prior.facts.length + 1);
  expect(current.facts.find(r => r.sourceRef === url("msg0"))?.text).toContain("Please test");
  expect(await invoke({ messages: ["m1"] })).toMatchObject({ status: "already_forwarded" });
  expect(await invoke({ messages: ["m2", "m1"] })).toMatchObject({ status: "already_forwarded", messages: ["m1"], remaining: ["m2"] });
  await expect(invoke({ updateId: result.updateId, messages: ["m1"] }, worker.workerThreadId!)).rejects.toThrow(/original accepted/);
  expect(send).toHaveBeenCalledOnce();
  expect(f.repo.sessions(to.id)).toHaveLength(1);
});

it("resolves exact source links without trusting a worker-supplied task ID or opaque message content", async () => {
  const { f, to, original, create } = await setup();
  const verify = (text: string, hint?: string) => {
    const input = structuredClone(original);
    input.facts[0].citations[0].quote = text;
    return resolveForwardTarget(f.repo, input, [acceptedMessages(input)[0]], hint).verified?.id;
  };
  expect(verify("See https://test.clickup.com/t/345/a21bc?x=3")).toBe(to.id);
  expect(verify("https://clickup.com.invalid/t/a21bc")).toBeUndefined();
  expect(verify("No reference", "AC_1-304")).toBeUndefined();
  expect(verify("No reference", to.id)).toBeUndefined();
  expect(verify("AC_1-304", "APP-1")).toBeUndefined();
  expect(verify("AC_1-304", "Maybe AC_1-304")).toBeUndefined();
  expect(verify("AC_1-304", targetUrl)).toBe(to.id);
  expect(verify("AC_1-304 or TASK-42")).toBeUndefined();
  expect(verify("XAC_1-304")).toBeUndefined();
  expect(verify("AC_1-304-extended")).toBeUndefined();
  expect(verify("AC_1-304")).toBe(to.id);
  expect(resolveForwardTarget(f.repo, original, acceptedMessages(original), targetUrl).verified).toBeNull();
  const jira = create("New workflow", "https://example.atlassian.net/browse/PRJ-42");
  expect(verify("https://example.atlassian.net/browse/PRJ-42?x=3")).toBe(jira.id);
  expect(verify("https://other.atlassian.net/browse/PRJ-42")).toBeUndefined();
  const pull = create("Review", "https://github.com/example/project/pull/42");
  expect(verify("https://github.com/Example/Project/pull/42")).toBe(pull.id);
  expect(verify("https://github.com/example/project/pull/42 and AC_1-304")).toBeUndefined();
  create("AC_1-304 - Duplicate");
  expect(verify("AC_1-304")).toBeUndefined();
  expect(verify(targetUrl)).toBe(to.id);
  f.repo.status(to.id, "done", to.revision);
  expect(verify(targetUrl)).toBeUndefined();
});

it("keeps all quotes from a long source message together in one delivery and scopes chat identities", async () => {
  const { f, original, invoke, store } = await setup();
  const first = original.facts[0].citations[0];
  const quotes = Array.from({ length: 19 }, (_, i) => ({ ...first,
    quote: "AC_1-304 record " + i + " " + "x".repeat(i === 1 ? 3900 : 780) }));
  const facts = quotes.map(c => ({ kind: "progress", text: "One source", citations: [c] }));
  f.repo.db.prepare("UPDATE source_sync_candidates SET value_json=? WHERE id=?")
    .run(JSON.stringify({ ...original, facts }), original.id);
  const send = vi.fn<typeof f.bb.sdk.threads.send>().mockResolvedValue({} as never);
  f.harness.sdk.stub("threads.send", send);
  expect((await invoke({})).messages).toHaveLength(1);
  expect(await invoke({ inspect: "m1" })).toMatchObject({ quotes: quotes.slice(0, 8).map(c => c.quote), nextOffset: 8 });
  expect(await invoke({ inspect: "m1", offset: 16 })).toMatchObject({ quotes: quotes.slice(16).map(c => c.quote), nextOffset: null });
  await expect(invoke({ inspect: "m1", messages: ["m1"] })).rejects.toThrow(/separately/);
  const result = await invoke({ messages: ["m1"] });
  const saved = store.candidate(result.updateId);
  expect(saved.facts.flatMap(fact => fact.citations)).toEqual(quotes);
  expect(saved.facts.every(fact => fact.citations.length <= 8 && fact.text.length <= 6000)).toBe(true);
  for (const { quote } of quotes) expect(saved.facts.some(fact => fact.text.includes(quote))).toBe(true);
  await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
  expect(messageKey(first)).toBe(messageKey({ ...first, url: first.url + "?from=web", callRef: "other" }));
  expect(messageKey(first)).not.toBe(messageKey({ ...first, url: first.url.replace("abc_def", "other") }));
  expect(messageKey(first)).not.toBe(messageKey({ ...first, occurredAt: "2026-03-01T22:00:00Z" }));
  const slack = { ...first, source: "slack" as const, url: "https://example.slack.com/archives/C123/p1765432100123456" };
  expect(messageKey(slack)).not.toBe(messageKey({ ...slack, url: slack.url.replace("C123", "C456") }));
  const clickup = { ...first, source: "clickup" as const, url: targetUrl };
  expect(messageKey(clickup)).toBe(messageKey({ ...clickup, url: "https://example.clickup.com/t/155/a21bc" }));
  expect(messageKey(clickup)).not.toBe(messageKey({ ...clickup, url: "https://app.clickup.com/t/z21bc" }));
});

it("brings an uncertain match to the person in the source chat, without exposing other dossiers", async () => {
  const { f, to, from, threadId, original, invoke, form, store } = await setup({ quotes: ["Can you switch it on?", "Keep this here."] });
  const result = invoke({ messages: ["m1"], suggestedTicket: "AC_1-304" });
  const question = await form();
  expect(question).toMatchObject({ threadId, rendererId: "forward-source-update", payload: { reason: "uncertain", suggestedId: to.id } });
  expect(JSON.stringify(question.payload)).not.toContain("Keep this here");
  const readQuotes = (ref: string) => f.harness.behavior.callRpc("forwardQuotes", { updateId: original.id, ref, offset: 0 });
  expect(await readQuotes("m1")).toEqual({ quotes: ["Can you switch it on?"], nextOffset: null });
  await expect(readQuotes("m2")).rejects.toThrow(/awaiting confirmation/);
  const targets = await f.harness.behavior.callRpc("forwardTargets", { origin: from.id, suggestedId: to.id, query: "scheduled", offset: 0 });
  expect(targets).toEqual({ items: [{ id: to.id, revision: to.revision, title: to.title, status: "open" }], nextOffset: null });
  expect(await invoke({ messages: ["m1"] })).toMatchObject({ status: "awaiting_confirmation" });
  expect(f.repo.kernel.getTask(to.id).revision).toBe(to.revision);
  f.harness.behavior.submitInteraction(question.id, { id: to.id, revision: to.revision });
  const saved = await result;
  await expect(readQuotes("m1")).rejects.toThrow(/awaiting confirmation/);
  expect(store.candidate(saved.updateId).forwardedFrom?.authorization).toBe("confirmed");
  await vi.waitFor(() => expect(store.candidate(saved.updateId).chatDelivery?.state).toBe("sent"));
});

it.each([{ enabled: false, askUser: false }, { enabled: true, askUser: true }])("asks before forwarding and obeys cancellation %o", async ({ enabled, askUser }) => {
  const { f, to, invoke, form, store } = await setup({ enabled });
  const result = invoke({ messages: ["m1"], askUser });
  const question = await form();
  expect(question.payload).toMatchObject({ reason: enabled ? "check" : "automatic-off" });
  f.harness.behavior.cancelInteraction(question.id);
  expect(await result).toMatchObject({ status: "cancelled" });
  expect(store.candidates()).toHaveLength(1);
  expect(f.repo.kernel.getTask(to.id).revision).toBe(to.revision);
  expect(f.repo.sessions(to.id)).toHaveLength(0);
  if (enabled) {
    const retry = invoke({ messages: ["m1"] });
    const again = await form();
    expect(again.payload).toMatchObject({ reason: "cancelled" });
    f.harness.behavior.cancelInteraction(again.id);
    expect(await retry).toMatchObject({ status: "cancelled" });
    expect(store.candidates()).toHaveLength(1);
  }
});

it("preserves waiting and pause, recording only one durable delivery across competing calls", async () => {
  const { f, to, invoke, store } = await setup({ waiting: true });
  const before = f.repo.kernel.getTask(to.id);
  f.repo.db.prepare("INSERT OR REPLACE INTO automation_state(key,value_json) VALUES (?,?)")
    .run("pause:" + to.id, JSON.stringify({ until: "manual" }));
  const results = await Promise.all([invoke({ messages: ["m1"] }), invoke({ messages: ["m1"] })]);
  expect(results.map(r => r.status).sort()).toEqual(["already_forwarded", "recorded"]);
  const target = store.candidate(results.find(r => r.status === "recorded").updateId);
  expect(target.chatDelivery).toMatchObject({ automatic: true, state: "pending" });
  expect(f.repo.sessions(to.id)).toHaveLength(0);
  expect(f.repo.kernel.getTask(to.id)).toMatchObject({ status: "waiting", waitingSince: before.waitingSince });
  expect(store.candidates()).toHaveLength(2);
});

it("respects a rejected message at the destination and protects pending reviews from becoming stale", async () => {
  const { f, to, original, invoke, store } = await setup();
  const other = { ...original, id: randomUUID(), taskId: to.id, resultTaskId: null, baseRevision: to.revision,
    status: "rejected", chatDelivery: undefined, proposalId: null, facts: [original.facts[0]] };
  f.repo.db.prepare("INSERT INTO source_sync_candidates VALUES (?,?,?,?,?,?)")
    .run(other.id, other.runId, to.id, other.status, "test-rejected", JSON.stringify(other));
  expect(await invoke({ messages: ["m1"] })).toMatchObject({ status: "already_handled", sent: false });
  const pending = { ...other, status: "pending", resolvedAt: null, facts: [original.facts[1]] };
  f.repo.db.prepare("UPDATE source_sync_candidates SET status='pending',value_json=? WHERE id=?")
    .run(JSON.stringify(pending), other.id);
  await expect(invoke({ messages: ["m1"] })).rejects.toThrow(/pending review/);
  expect(store.candidates()).toHaveLength(2);
  expect(store.candidate(other.id).status).toBe("pending");
  expect(f.repo.kernel.getTask(to.id).revision).toBe(to.revision);
});

it("rechecks the destination revision after the picker, without a partial save", async () => {
  const { f, to, invoke, form, store } = await setup({ enabled: false });
  const result = invoke({ messages: ["m1"] });
  const question = await form();
  f.repo.status(to.id, "done", to.revision);
  f.harness.behavior.submitInteraction(question.id, { id: to.id, revision: to.revision });
  await expect(result).rejects.toThrow(/changed|closed/i);
  expect(store.candidates()).toHaveLength(1);
});

it("rejects foreign threads, non-conversations, stopped workers, forged fields and unsaved refs", async () => {
  const { f, to, invoke, original, session, store } = await setup();
  const other = await f.start(to.id, to.revision);
  for (const thread of ["unbound", other.workerThreadId!])
    await expect(invoke({ messages: ["m1"] }, thread)).rejects.toThrow(/current work conversation|delivered/);
  await expect(invoke({ messages: ["m1"], taskId: to.id, confirmed: true, text: "Forged" })).rejects.toThrow();
  for (const messages of [["m3"], ["m1", "m1"], []]) await expect(invoke({ messages })).rejects.toThrow();
  const patch = (change: Partial<SyncCandidate>) => f.repo.db.prepare("UPDATE source_sync_candidates SET value_json=? WHERE id=?")
    .run(JSON.stringify({ ...original, ...change }), original.id);
  patch({ recordFactIndexes: [1] });
  expect((await invoke({})).messages.map((x: { excerpt: string }) => x.excerpt)).toEqual(["Unrelated original work."]);
  await expect(invoke({ messages: ["m2"] })).rejects.toThrow(/available/);
  patch({ chatDelivery: { ...original.chatDelivery!, state: "failed" } });
  await expect(invoke({})).rejects.toThrow(/delivered/);
  patch({});
  f.repo.saveSession({ ...session, status: "completed" });
  await expect(invoke({})).rejects.toThrow(/current work/);
  expect(store.candidates()).toHaveLength(1);
});
