import { afterEach, expect, it, vi } from "vitest";
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { fixture } from "../test-support.js";
import { sessionSchema } from "../contracts.js";
import { STYLE_TOOL } from "./style.js";
import { digest } from "./review.js";

const hosts: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => { for (const f of hosts.splice(0)) await f.harness.lifecycle.dispose(); });
const config = { skill: "work-style", model: "gpt-6-astra", providerId: "codex", references: ["references/examples.md"], checks: ["signoff"] };
const reply = ["Background for the worker only", "Slack · [person](https://example.org/private)", "```text\nCan you check this?\nThanks!\n```",
  "Email · [team](https://example.org/other)", "```text\nReady.\n```"].join("\n\n");

async function setup(options: { read?: boolean; model?: string; text?: string; disabled?: boolean; assignment?: boolean } = {}) {
  const draftChecks = options.disabled ? "" : JSON.stringify({ ...config, model: options.model ?? config.model });
  const f = await fixture({ settings: { draftChecks } });
  hosts.push(f);
  const task = await f.create("Private task context");
  const start = f.startInput(task.id, task.revision);
  const session = sessionSchema.parse(await f.harness.behavior.callRpc("start", options.assignment ? start : { ...start, criteria: [] }));
  const threadId = session.workerThreadId!, messageId = "row:assistant:final", turnId = "turn-2";
  const worker = f.threads.get(threadId)!;
  const text = options.text ?? reply;
  const query = { threadId, messageId, turnId, index: 0 };
  const path = "/home/person/skills/work-style/SKILL.md";
  const sdk = f.harness.inspection.sdk;
  sdk.stub("skills.list", () => ({ skills: [{ name: config.skill, scope: "bb-project", filePath: "/checkout/SKILL.md", id: "fake" },
    { name: config.skill, scope: "bb-user", filePath: path, id: "style" }] }));
  sdk.stub("skills.getContent", ({ skillId, path }) => {
    if (skillId !== "style") throw Error("Unexpected guide");
    return { content: path === "SKILL.md" ? "Use plain English." : "An approved example.", revision: "v1" };
  });
  const scope = { kind: "turn", turnId } as const;
  const event = (seq: number) => ({ id: "e" + seq, threadId, scope, seq, createdAt: Date.now() });
  sdk.stub("threads.events.list", ({ beforeSeq }) => beforeSeq ? [
    { ...event(8), scope: { ...scope, turnId: options.read ? turnId : "turn-1" }, type: "item/completed",
      data: { item: { type: "fileRead", id: "f", path, status: "completed" } } },
    { ...event(7), type: "turn/started", data: {} },
  ] : [
    { ...event(12), type: "turn/completed", data: { status: "completed" } },
    { ...event(11), type: "item/completed", data: { item: { type: "agentMessage", id: "a", text } } },
  ]);
  const stubMessage = () => f.harness.inspection.sdk.stub("threads.message", () => ({ message: { id: messageId, turnId, threadId, sourceSeqStart: 10, sourceSeqEnd: 11,
    messageSeq: 11, kind: "conversation", role: "assistant", text }, before: [], after: [] }));
  stubMessage();
  const emit = () => f.harness.behavior.emitThreadEvent("thread.idle", { thread: { ...worker, status: "idle" }, lastAssistantText: text });
  const status = (index = 0) => f.harness.behavior.callRpc("draftCheck", { ...query, index });
  const cli = () => f.harness.behavior.runCli(["draft-check", threadId, "11", "--json"]);
  const count = () => sdk.callsTo("threads.spawn").length;
  async function complete(output: unknown, reload = false, change?: "model" | "payload" | "tool" | "follow-up" | "failed") {
    const reviewer = [...f.threads.values()].find(t => t.visibility === "hidden")!;
    expect(reviewer).toBeTruthy();
    const launch = sdk.callsTo("threads.spawn").at(-1)![0] as Parameters<typeof f.bb.sdk.threads.spawn>[0];
    if (reload) await f.reload();
    const request = { ...event(1), type: "client/turn/requested", threadId: reviewer.id,
      data: { source: "spawn", execution: { model: change === "model" ? "other" : launch.model },
        input: [{ type: "text", text: change === "payload" ? "Changed text" : launch.prompt }] } };
    f.harness.inspection.sdk.stub("threads.events.list", () => [request,
      ...(change === "follow-up" ? [request] : []),
      { ...event(2), threadId: reviewer.id, type: "item/completed", data: { item: { type: change === "tool" ? "toolCall" : "agentMessage" } } },
      { ...event(3), threadId: reviewer.id, type: "turn/completed", data: { status: change === "failed" ? "interrupted" : "completed" } },
    ]);
    await f.idle(reviewer.id, output);
    const service = f.harness.behavior.runService("draft-checks");
    try { await vi.waitFor(() => expect(f.threads.get(reviewer.id)?.archivedAt).toBeTruthy()); }
    finally { service.controller.abort(); await service.done; }
  }
  return { f, threadId, status, emit, complete, count, cli, query, task, stubMessage };
}

it("checks a new reply automatically, keeps both results separate and never starts work on a renderer read", async () => {
  const { f, threadId, status, emit, complete, count, cli, query, task } = await setup();
  const before = f.repo.detail(task.id);
  expect(await status()).toBeNull();
  expect(count()).toBe(1);
  await Promise.all([emit(), emit()]);
  await vi.waitFor(() => expect(count()).toBe(2));
  expect(await status()).toMatchObject({ status: "checking", skill: "missing", warnings: [expect.stringMatching(/closing/)] });
  expect(await status(1)).toMatchObject({ digest: digest("Ready."), warnings: [] });
  const launch = f.harness.inspection.sdk.callsTo("threads.spawn")[1][0] as Parameters<typeof f.bb.sdk.threads.spawn>[0];
  expect(launch).toMatchObject({ visibility: "hidden", providerId: "codex", model: config.model, reasoningLevel: "low", permissionMode: "accept-edits" });
  expect(launch.prompt).toContain("Use plain English.");
  expect(launch.prompt).toContain("An approved example.");
  expect(launch.prompt).not.toMatch(/Private task context|Background for|example.org|row:assistant/);
  const context = makePluginAgentConfigurationContext({ origin: { pluginId: "247c" }, thread: { id: "thread_2" }, pluginMetadata: launch.pluginMetadata });
  const role = await f.harness.behavior.resolveAgentConfiguration(context);
  expect(role.tools).toHaveLength(0);
  expect(role.instructions).toMatch(/No tools/);
  expect((await f.harness.behavior.runCli(["list"], { threadId: "thread_2" })).exitCode).toBe(1);
  expect((await f.harness.behavior.runCli(["draft-check", threadId, "11"], { threadId })).exitCode).toBe(1);
  await complete({ drafts: [{ index: 1, issues: [] }, { index: 0, issues: ["Drop the sign-off."] }] });
  await emit();
  expect((await cli()).exitCode).toBe(0);
  expect(await status()).toMatchObject({ skill: "missing", status: "complete", issues: ["Drop the sign-off."] });
  expect(await status(1)).toMatchObject({ status: "complete", issues: [] });
  expect(await f.harness.behavior.callRpc("draftCheck", { ...query, turnId: "turn-1" })).toBeNull();
  expect(await f.harness.behavior.callRpc("draftCheck", { ...query, messageId: "other" })).toBeNull();
  expect(count()).toBe(2);
  expect(f.repo.detail(task.id)).toEqual(before);
  const persisted = await Promise.all((await f.bb.storage.kv.list("draft-review-v1:")).map(k => f.bb.storage.kv.get(k)));
  expect(JSON.stringify(persisted)).not.toMatch(/Use plain English|approved example|Can you check this|example.org/);
});

it("supplies the selected user skill to workers and continues a pending review across reload without resubmitting", async () => {
  const { f, threadId, cli, status, complete } = await setup({ read: true });
  const role = await f.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ origin: { pluginId: "247c" }, thread: { id: threadId } }));
  expect(role.tools.map(t => t.name)).toEqual(expect.arrayContaining([STYLE_TOOL, "c247_forward_update"]));
  const guide = await f.harness.behavior.callAgentTool(STYLE_TOOL, {}, { threadId });
  expect(guide).toContain("An approved example.");
  await expect(f.harness.behavior.callAgentTool(STYLE_TOOL, {}, { threadId: "other" })).rejects.toThrow(/work conversations/);
  expect((await cli()).exitCode).toBe(0);
  await complete({ drafts: [{ index: 0, issues: [] }, { index: 1, issues: [] }] }, true);
  expect(await status(1)).toMatchObject({ status: "complete", skill: "read", warnings: [], issues: [] });
  await f.reload();
  expect(await status(1)).toMatchObject({ status: "complete", skill: "read" });
  expect(f.threads.size).toBe(2);
});

it("also checks drafts from visible assignment workers with acceptance criteria", async () => {
  const { f, threadId, cli, status } = await setup({ assignment: true });
  const role = await f.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ origin: { pluginId: "247c" }, thread: { id: threadId } }));
  expect(role.tools.map(t => t.name)).toEqual(expect.arrayContaining([STYLE_TOOL, "c247_submit_result"]));
  expect(role.tools.map(t => t.name)).not.toContain("c247_forward_update");
  expect((await cli()).exitCode).toBe(0);
  expect(await status()).toMatchObject({ status: "checking", skill: "missing" });
});

it("revises only flagged replies in the original review and recovers a verified revision after reload", async () => {
  const { f, emit, status, complete, count, cli, stubMessage } = await setup();
  await emit();
  await vi.waitFor(() => expect(count()).toBe(2));
  const answer = { drafts: [
    { index: 1, issues: [], rewrite: "Unrequested change." },
    { index: 0, issues: ["Drop the sign-off."], rewrite: "Could you check this?" },
  ] };
  await complete(answer, true);
  const expected = { status: "complete", skill: "missing", issues: answer.drafts[1].issues, rewrite: answer.drafts[1].rewrite };
  expect(await status()).toMatchObject(expected);
  expect(await status(1)).not.toHaveProperty("rewrite");
  const kv = f.bb.storage.kv;
  const saved = await Promise.all((await kv.list("draft-review-v1:")).map(k => kv.get(k)));
  expect(JSON.stringify(saved)).not.toMatch(/Could you check this|Can you check this|Unrequested change/);
  await f.reload();
  expect(await status()).toMatchObject(expected);
  stubMessage();
  expect((await cli()).exitCode).toBe(0);
  expect(f.threads.size).toBe(2);
  await f.reload();
  f.harness.inspection.sdk.stub("threads.output", () => ({ output: JSON.stringify({
    drafts: [{ ...answer.drafts[1], rewrite: "Substituted after the review." }, answer.drafts[0]],
  }) }));
  expect(await status()).not.toHaveProperty("rewrite");
  expect(await status()).toMatchObject({ warnings: expect.arrayContaining([expect.stringContaining("no longer available")]) });
  expect(f.threads.size).toBe(2);
});

it("rejects a changed amount without losing feedback or a different draft's valid revision", async () => {
  const { cli, complete, status } = await setup({ text: reply.replace("Ready.", "Please check $500. Thanks!") });
  await cli();
  await complete({ drafts: [
    { index: 0, issues: ["Shorten."], rewrite: "Can you check this?" },
    { index: 1, issues: ["Remove closing."], rewrite: "Please check $50." },
  ] });
  expect(await status()).toMatchObject({ rewrite: "Can you check this?" });
  expect(await status(1)).toMatchObject({ status: "complete", issues: ["Remove closing."],
    warnings: expect.arrayContaining([expect.stringContaining("could not be verified")]) });
  expect(await status(1)).not.toHaveProperty("rewrite");
});

it("retains the local warning when the model fails to account for every block", async () => {
  const { cli, complete, status } = await setup();
  await cli();
  await complete({ drafts: [{ index: 0, issues: [] }] });
  expect(await status()).toMatchObject({ status: "unavailable", skill: "missing", warnings: [expect.any(String)] });
  expect(await status(1)).toMatchObject({ status: "unavailable" });
});

it.each(["model", "payload", "tool", "follow-up", "failed"] as const)("rejects an untrusted review after a change to %s", async change => {
  const { cli, complete, status } = await setup({ read: true });
  await cli();
  await complete({ drafts: [{ index: 0, issues: [] }, { index: 1, issues: [] }] }, false, change);
  expect(await status(1)).toMatchObject({ status: "unavailable", skill: "read", issues: [] });
});

it("stops a timed-out reviewer, preserving local results and without resubmitting the draft", async () => {
  const { f, cli, status, count } = await setup();
  await cli();
  const reviewer = [...f.threads.values()].find(t => t.visibility === "hidden")!;
  const time = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 121_000);
  const service = f.harness.behavior.runService("draft-checks");
  try { await vi.waitFor(() => expect(f.threads.get(reviewer.id)?.archivedAt).toBeTruthy()); }
  finally { time.mockRestore(); service.controller.abort(); await service.done; }
  expect(await status()).toMatchObject({ status: "unavailable", skill: "missing" });
  expect(count()).toBe(2);
});

it("cannot silently change the model or use a checkout skill when the user skill is missing", async () => {
  const a = await setup({ model: "missing" });
  await a.cli();
  expect(a.count()).toBe(1);
  expect(await a.status()).toMatchObject({ status: "unavailable" });
  const b = await setup();
  b.f.harness.inspection.sdk.stub("skills.list", () => ({ skills: [{ name: config.skill, scope: "bb-project", filePath: "/fake", id: "fake" }] }));
  await b.cli();
  expect(b.count()).toBe(1);
  expect(await b.status()).toMatchObject({ status: "unavailable", skill: "unknown" });
});

it("leaves other text blocks, unrelated chats and unconfigured installations alone", async () => {
  const plain = await setup({ text: "Console\n```text\nAn ordinary example\n```" });
  expect((await plain.cli()).exitCode).toBe(1);
  expect((await plain.f.harness.behavior.runCli(["draft-check", "another", "11"])).exitCode).toBe(1);
  const off = await setup({ disabled: true });
  await off.emit();
  expect((await off.cli()).exitCode).toBe(1);
  expect(await off.status()).toBeNull();
  expect(off.count()).toBe(1);
  expect(plain.count()).toBe(1);
});
