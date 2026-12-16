import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { syncCandidateSchema } from "./contracts.js";
import type { TaskDossier, TaskRecord } from "./core/types.js";
import { planSourceAnalysis } from "./source-analysis.js";
import { SOURCE_PAGE_BYTES, type SourceExport } from "./source-collector.js";
import { INLINE_SNAPSHOT_BYTES, snapshotDetails, snapshotPage, sourceSnapshot } from "./source-sync-snapshot.js";

const at = "2026-09-10T12:00:00.000Z";
const bundle: SourceExport = { version: 1, runId: randomUUID(), startedAt: at, finishedAt: at, calls: [], reports: [], elapsedMs: 0,
  documents: [{ ref: "export:1", tool: "get_thread", source: "gmail", args: { threadId: "abcdef1234567890" },
    content: "Check APP-84, https://github.com/example/project/pull/42 and Slack reply 1757500000.000100" }] };

function task(title: string, status: TaskRecord["status"], summary: string): TaskDossier {
  const id = randomUUID();
  return {
    task: { id, title, status, revision: 12, createdAt: at, updatedAt: at },
    projection: { taskId: id, customer: "Example", summary, nextStep: "Check the reply", artifacts: [], blockers: [], openQuestions: [], updatedAt: at },
    planning: { urgent: false, important: true, revision: 1 }, facts: [],
  };
}

function candidate(taskId: string | null, count = 1) {
  return syncCandidateSchema.parse({
    id: randomUUID(), runId: randomUUID(), taskId, title: "Send the update", rationale: "New request", confidence: 1,
    status: "pending", baseRevision: taskId ? 12 : null, createdAt: at, resolvedAt: null, before: null, proposalId: null, resultTaskId: null,
    changes: {}, recordFactIndexes: [0],
    facts: Array.from({ length: count }, (_, i) => ({ kind: "progress", text: "Progress " + i,
      citations: [{ callRef: "export:1", messageId: "message" + i, source: "gmail", occurredAt: at, url: "https://example.com/mail",
        quote: count === 1 ? "A new request" : 'Quoted "text" 😀\\\n'.repeat(210) + i }] })),
  });
}

it("preserves the full cards for small runs", () => {
  const closed = task("Old issue", "done", "Completed earlier");
  const result = sourceSnapshot([closed], [], bundle);
  expect(result.pages).toEqual([]);
  expect(result.text).toContain(closed.projection.summary);
  expect(result.text).not.toContain("indexed");
});

it("indexes all historical tasks and keeps full active, pending and source-linked cards beyond the display limit", () => {
  const archive = Array.from({ length: 600 }, (_, i) => task("Prior request " + i, i % 2 ? "archived" : "done", "Old decision ".repeat(120)));
  const indexed = archive.at(-1)!;
  indexed.projection.summary = "Find this unique token: AX71";
  indexed.projection.artifacts.push({ label: "Report", uri: "https://example.com/item" });
  const targets = [
    task("Active", "open", "First action"), task("Awaiting a reply", "waiting", "Wait for a specific result"),
    task("Mail", "done", "https://mail.google.com/mail/u/0/#all/abcdef1234567890"),
    task("Ticket", "archived", "Resolved APP-84"),
    task("Reply", "done", "https://example.slack.com/archives/C0123456789/p1757500000000100"),
    task("Code", "archived", "https://github.com/example/project/pull/42/files"),
    task("Prior proposal", "done", "Still needs reconciliation"),
  ];
  const dossiers = [...archive, ...targets], pending = candidate(targets.at(-1)!.task.id);
  const plan = planSourceAnalysis(bundle, "test", { dayWork: {}, dayComplete: true, policy: "" }, true, undefined, dossiers);
  expect(Buffer.byteLength(sourceSnapshot(dossiers, [pending]).text)).toBeGreaterThan(768 * 1024);
  const { text, pages } = sourceSnapshot(dossiers, [pending], bundle, plan);
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(INLINE_SNAPSHOT_BYTES);
  expect(pages).toHaveLength(0);
  expect(text).toContain(JSON.stringify([pending]));
  expect(text).toContain("c247_sync_snapshot");
  const cards = JSON.parse(text.split("TASK SNAPSHOT AT RUN START")[1].split("\n")[1]);
  expect(cards).toHaveLength(dossiers.length);
  const byId = new Map(cards.map((c: TaskRecord) => [c.id, c]));
  for (const { task, projection } of targets) expect(byId.get(task.id)).toMatchObject({ summary: projection.summary, nextStep: projection.nextStep, status: task.status });
  for (const { task } of archive) expect(byId.get(task.id)).toMatchObject({ title: task.title, revision: 12, status: task.status, indexed: true });
  expect(text).not.toContain("AX71");
  const result = snapshotDetails(bundle.runId, dossiers, 0, undefined, "ax71");
  expect(JSON.parse(result.content)).toMatchObject([{ id: indexed.task.id, summary: indexed.projection.summary, links: ["https://example.com/item"] }]);
  expect(snapshotDetails(bundle.runId, dossiers, 0, indexed.task.id)).toEqual(result);
  expect(JSON.parse(snapshotDetails(bundle.runId, dossiers, 0, undefined, "absent").content)).toEqual([]);
  expect(() => snapshotDetails(bundle.runId, dossiers, 0, "missing")).toThrow(/not found/);
});

it("retains oversized pending evidence, reviewed decisions and multi-page task fields without splitting emoji", () => {
  const pending = candidate(null, 100);
  const reviewed = { ...candidate(null), status: "rejected" as const };
  const { text, pages } = sourceSnapshot([], [pending, reviewed], bundle);
  expect(text).toContain("REQUIRED snapshot pages");
  expect(text).toContain(reviewed.id);
  expect(text).toContain("gmail:message0");
  expect(pages.length).toBeGreaterThan(10);
  for (let n = 0; n < pages.length; n++) {
    const page = snapshotPage(bundle.runId, pages, n);
    expect(page.nextPage).toBe(n + 1 < pages.length ? n + 1 : null);
    expect(Buffer.byteLength(JSON.stringify(page, null, 2))).toBeLessThanOrEqual(SOURCE_PAGE_BYTES);
    expect(page.content).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
  }
  expect(pages.join("")).toContain(JSON.stringify([pending]));
  expect(() => snapshotPage(bundle.runId, pages, pages.length)).toThrow(/not found/);
  const large = task("Large reply", "done", '🔥漢字"\\\n'.repeat(6000));
  let content = "", page = 0;
  for (;;) {
    const result = snapshotDetails(bundle.runId, [large], page, large.task.id);
    expect(Buffer.byteLength(JSON.stringify(result, null, 2))).toBeLessThanOrEqual(SOURCE_PAGE_BYTES);
    content += result.content;
    if (result.nextPage === null) break;
    page = result.nextPage;
  }
  expect(page).toBeGreaterThan(0);
  expect(JSON.parse(content)[0].summary).toEqual(large.projection.summary);
});
