import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { collectSources } from "./source-collector.js";
import type { SourceConnections } from "./source-connectors.js";
import type { SyncRun } from "./contracts.js";
import type { TaskDossier } from "./core/types.js";
import { validateSyncReports } from "./source-sync.js";

const since = "2026-12-01T11:00:12Z", until = "2026-12-01T15:00:10Z";
function run(): SyncRun {
  return { id: randomUUID(), status: "starting", threadId: null, provider: "codex", model: "test", startedAt: until,
    finishedAt: null, until, manualSince: null, ranges: { gmail: { since, previous: since }, slack: { since, previous: since }, jira: { since, previous: since } },
    reports: [], error: null, suggestions: 0, duplicates: 0, fingerprint: "test" };
}
const response = (data: unknown) => ({ content: [{ type: "text", text: JSON.stringify(data) }] });
const ids = (count: number, start = 0) => Array.from({ length: count }, (_, i) => ({ id: `thread-${i + start}` }));

it("finds fresh Gmail messages using calendar dates, quotes identifiers and bounds PR searches", async () => {
  const queries: string[] = [];
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") {
        const query = String(args.query); queries.push(query);
        // Reproduces a connector that silently returns no results for Unix dates.
        if (/\b(?:after|before):[0-9]{10}\b/.test(query)) return response({});
        if (query.startsWith('"https://github.com/')) return response({});
        return response({ threads: ids(1), resultCountEstimate: "1" });
      }
      return response({ id: args.threadId, messages: [
        { id: "old", threadId: args.threadId, date: "2026-12-01T10:00:00Z", plaintextBody: "Earlier context" },
        { id: "fresh", threadId: args.threadId, date: "2026-12-01T14:23:02Z", plaintextBody: "Please check https://github.com/acme/app/pull/42" },
        { id: "future", threadId: args.threadId, date: "2026-12-01T16:00:00Z", plaintextBody: "After the cutoff" },
      ] });
    } },
  };
  const dossiers = [{ task: { status: "open" }, summary: "APP-123 SO12345" }] as unknown as TaskDossier[];
  const bundle = await collectSources(run(), dossiers, { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(queries).toContain("is:unread in:inbox after:2026/12/01 before:2026/12/02");
  expect(queries).toContain('after:2026/12/01 before:2026/12/02 {"APP-123" "SO12345"}');
  expect(queries).toContain('"https://github.com/acme/app/pull/42" before:2026/12/02');
  expect(bundle.reports[0].status).toBe("complete");
  expect(bundle.documents).toHaveLength(1);
  expect(JSON.parse(bundle.documents[0].content).messages.map((m: { id: string }) => m.id)).toEqual(["old", "fresh"]);
});

it.each([
  { count: 5, estimate: "72", expected: "partial" },
  { count: 2, estimate: "72", expected: "partial" },
  { count: 1, estimate: "72", expected: "partial" },
  { count: 0, estimate: "72", expected: "partial" },
  { count: 50, estimate: "9950", expected: "partial" },
  { count: 50, estimate: "50", expected: "partial" },
  { count: 50, estimate: undefined, expected: "partial" },
  { count: 0, estimate: undefined, expected: "complete" },
])("checks Gmail page coverage with $count threads and estimate=$estimate", async ({ count, estimate, expected }) => {
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") return response(String(args.query).includes("is:unread") ? {} : { threads: ids(count), resultCountEstimate: estimate });
      return response({ id: args.threadId, messages: [] });
    } },
  };
  const bundle = await collectSources(run(), [], { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(bundle.reports[0].status).toBe(expected);
  if (estimate && Number(estimate) > count) {
    expect(bundle.reports[0].detail).toContain(`estimated ${estimate}`);
    expect(bundle.reports[0].detail).toContain("no nextPageToken");
    expect(bundle.reports[0].paginationComplete).toBe(false);
  }
});

it("compares the estimate with unique threads across all successfully paged results", async () => {
  const tokens: unknown[] = [];
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") {
        if (String(args.query).includes("is:unread")) return response({});
        tokens.push(args.pageToken);
        return response(args.pageToken ? { threads: ids(1, 50), resultCountEstimate: "51" }
          : { threads: ids(50), resultCountEstimate: "51", nextPageToken: "next-page" });
      }
      return response({ id: args.threadId, messages: [] });
    } },
  };
  const bundle = await collectSources(run(), [], { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(tokens).toEqual([undefined, "next-page"]);
  expect(bundle.reports[0]).toMatchObject({ status: "complete", threadsRead: 51, paginationComplete: true });
});

it("confirms a short Gmail result through a real cursor when the estimate changes with page size", async () => {
  const searches: Record<string, unknown>[] = [], reads: unknown[] = [];
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool !== "search_threads") {
        reads.push(args.threadId);
        return response({ id: args.threadId, messages: [] });
      }
      if (String(args.query).includes("is:unread")) return response({});
      searches.push(args);
      if (args.pageSize === 50) return response({ threads: ids(16), resultCountEstimate: "274" });
      return response(args.pageToken
        ? { threads: ids(7, 9).reverse(), resultCountEstimate: "612" }
        : { threads: ids(9), resultCountEstimate: "201", nextPageToken: "verify" });
    } },
  };
  const bundle = await collectSources(run(), [], { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(searches).toEqual([searches[0], { ...searches[0], pageSize: 9 }, { ...searches[0], pageSize: 9, pageToken: "verify" }]);
  expect(reads).toHaveLength(16);
  expect(new Set(reads)).toEqual(new Set(ids(16).map(t => t.id)));
  expect(bundle.reports[0]).toMatchObject({ status: "complete", scanned: 16, threadsRead: 16, paginationComplete: true });
  expect(bundle.reports[0].callRefs).toHaveLength(20);
  expect(validateSyncReports(bundle.reports, bundle.calls, [])[0].status).toBe("complete");
});

it.each(["no cursor", "repeated cursor", "more", "different ids", "duplicate", "missing", "malformed", "same estimate", "no estimate", "failed", "budget"])(
  "keeps the Gmail gap if a smaller search cannot confirm the exact set (%s)", async mode => {
    let queries = 0;
    const connections: SourceConnections = {
      slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
      gmail: { close: async () => {}, async call(tool, args) {
        if (tool !== "search_threads") return response({ id: args.threadId, messages: [] });
        if (String(args.query).includes("is:unread")) return response({});
        queries++;
        if (args.pageSize === 50) return response({ threads: ids(5), resultCountEstimate: "72" });
        if (!args.pageToken) return response({ threads: ids(3), nextPageToken: mode === "no cursor" ? undefined : "check" });
        if (mode === "failed") return { ...response({ error: "Access denied", statusCode: 403 }), isError: true };
        const threads = mode === "different ids" ? ids(2, 4) : mode === "duplicate" ? ids(2, 2)
          : mode === "missing" ? ids(1, 3) : mode === "malformed" ? [null, {}] : ids(2, 3);
        return response({ threads, resultCountEstimate: mode === "same estimate" ? "72" : mode === "no estimate" ? undefined : "100",
          nextPageToken: mode === "repeated cursor" ? "check" : undefined, has_more: mode === "more" });
      } },
    };
    const bundle = await collectSources(run(), [], { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity,
      ...(mode === "budget" ? { maxCalls: 3 } : {}) });
    expect(queries).toBe(mode === "budget" || mode === "no cursor" ? 2 : 3);
    expect(bundle.reports[0]).toMatchObject({ status: "partial", paginationComplete: false });
    expect(bundle.reports[0].detail).toContain("pagination is incomplete");
    if (mode === "different ids") expect(bundle.reports[0].threadsRead).toBe(6);
  });

it.each([false, true])("recovers a long Gmail interval by day and preserves a partial day's gap: %s", async (incompleteDay) => {
  const dates = ["2026/11/29", "2026/11/30", "2026/12/01"], queries: string[] = [], reads: string[] = [];
  const recovery = run(); recovery.ranges.gmail.since = "2026-11-29T12:00:00Z";
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") {
        const query = String(args.query); queries.push(query);
        if (query.startsWith("is:unread")) return response({});
        const index = dates.findIndex(date => query.startsWith(`after:${date} `));
        // The unsplit range exceeds the connector page limit and has no cursor.
        if (query.includes("after:2026/11/29 before:2026/12/02")) return response({ threads: ids(50), resultCountEstimate: "80" });
        return response({ threads: ids(30, index * 25), resultCountEstimate: incompleteDay && index === 1 ? "72" : "30" });
      }
      reads.push(String(args.threadId)); return response({ id: args.threadId, messages: [] });
    } },
  };
  const bundle = await collectSources(recovery, [], { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(queries.filter(query => query.startsWith("after:")).map(query => query.split(" ").slice(0, 2).join(" "))).toEqual([
    "after:2026/11/29 before:2026/11/30", "after:2026/11/30 before:2026/12/01",
    ...(incompleteDay ? ["after:2026/11/30 before:2026/12/01"] : []), "after:2026/12/01 before:2026/12/02",
  ]);
  expect(reads).toHaveLength(80);
  expect(new Set(reads).size).toBe(80);
  expect(bundle.reports[0]).toMatchObject({ status: incompleteDay ? "partial" : "complete", paginationComplete: !incompleteDay });
});

it("stops a long daily search at the call budget without claiming the remaining days were checked", async () => {
  const recovery = run(); recovery.ranges.gmail.since = "2026-01-01T12:00:00Z";
  let searches = 0;
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call() { searches++; return response({}); } },
  };
  const bundle = await collectSources(recovery, [], { connect: async () => connections, maxCalls: 4, gmailQuotaUnitsPerMinute: Infinity });
  expect(searches).toBe(4);
  expect(bundle.reports[0]).toMatchObject({ status: "partial", paginationComplete: false });
  expect(bundle.reports[0].detail).toContain("before all calendar days were checked");
});

const linkedId = "abcdef0123456789", messageId = "fedcba9876543210";
const linkedDossiers = [{ task: { status: "open" }, summary: `https://mail.google.com/mail/u/0/#all/${linkedId}` }] as unknown as TaskDossier[];
const missingMessage = () => ({ ...response({ text: "Requested entity was not found." }), isError: true });
const linkedThread = (id = linkedId) => ({ id, messages: [
  { id: messageId, threadId: id, date: "2026-12-01T10:00:00Z", plaintextBody: "Earlier linked conversation" },
] });

it.each(["response", "exception", "http404", "large"])("reads a linked Gmail thread after a missing message (%s)", async (mode) => {
  const reads: string[] = [];
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") return response({});
      reads.push(`${tool}:${args.messageId ?? args.threadId}`);
      if (tool === "get_message") {
        if (mode === "exception") throw new Error("Requested entity was not found.");
        if (mode === "http404") return { ...response({ error: "Not Found", statusCode: 404 }), isError: true };
        return missingMessage();
      }
      const thread = linkedThread();
      if (mode === "large") {
        thread.messages[0].plaintextBody = "Earlier context. ".repeat(50_000);
        thread.messages.push({ ...thread.messages[0], id: "fedcba9876543211", plaintextBody: "Another message. ".repeat(50_000) });
      }
      return response(thread);
    } },
  };
  const bundle = await collectSources(run(), linkedDossiers, { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(reads).toEqual([`get_message:${linkedId}`, `get_thread:${linkedId}`]);
  expect(bundle.documents).toHaveLength(mode === "large" ? 2 : 1);
  expect(JSON.parse(bundle.documents[0].content).messages[0].id).toBe(messageId);
  const missing = bundle.calls.find(c => c.tool === "gmail.get_message")!;
  expect(missing.completed).toBe(false);
  expect(bundle.reports[0].callRefs).not.toContain(missing.ref);
  expect(validateSyncReports(bundle.reports, bundle.calls, linkedDossiers)[0]).toMatchObject({ status: "complete", paginationComplete: true, linkedTasksChecked: true });
});

it.each(["missing", "wrong-thread", "malformed", "oversized-message", "partial-large", "budget"])("preserves the gap when the Gmail thread fallback is incomplete (%s)", async (mode) => {
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool) {
      if (tool === "search_threads") return response({});
      if (tool === "get_message" || mode === "missing") return missingMessage();
      if (mode === "malformed") return response({ id: linkedId });
      const thread = linkedThread(mode === "wrong-thread" ? messageId : linkedId);
      if (mode === "oversized-message") thread.messages[0].plaintextBody = "Earlier context. ".repeat(200_000);
      if (mode === "partial-large") thread.messages.push({ ...thread.messages[0], id: "fedcba9876543211", plaintextBody: "Another message. ".repeat(200_000) });
      return response(thread);
    } },
  };
  const bundle = await collectSources(run(), linkedDossiers, { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity, ...(mode === "budget" ? { maxCalls: 3 } : {}) });
  expect(bundle.reports[0]).toMatchObject({ status: "partial", paginationComplete: false, linkedTasksChecked: false });
  expect(bundle.reports[0].detail).toContain("Requested entity was not found.");
  expect(bundle.reports[0].callRefs).toContain(bundle.calls.find(c => c.tool === "gmail.get_message")!.ref);
});

it.each([
  { text: "Permission denied", statusCode: 403 },
  { text: "Requested entity was not found.", statusCode: 403 },
  { text: "Too many requests", statusCode: 429 },
  { text: "Service unavailable", statusCode: 503 },
])("does not reinterpret Gmail errors as thread IDs: $statusCode $text", async (failure) => {
  let threadsRead = 0;
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool) {
      if (tool === "search_threads") return response({});
      if (tool === "get_thread") { threadsRead++; return response(linkedThread()); }
      return { ...response(failure), isError: true };
    } },
  };
  const bundle = await collectSources(run(), linkedDossiers, { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity, retryDelayMs: () => 0 });
  expect(threadsRead).toBe(0);
  expect(bundle.reports[0].status).toBe("partial");
});

it("resolves a Gmail message permalink to its different canonical thread ID", async () => {
  const reads: string[] = [];
  const connections: SourceConnections = {
    slack: { error: "Unavailable" }, jira: { error: "Unavailable" },
    gmail: { close: async () => {}, async call(tool, args) {
      if (tool === "search_threads") return response({});
      reads.push(`${tool}:${args.messageId ?? args.threadId}`);
      return response(tool === "get_message" ? { id: linkedId, threadId: messageId } : {
        id: messageId, messages: [{ id: linkedId, threadId: messageId, date: since, plaintextBody: "Linked message" }],
      });
    } },
  };
  const bundle = await collectSources(run(), linkedDossiers, { connect: async () => connections, gmailQuotaUnitsPerMinute: Infinity });
  expect(reads).toEqual([`get_message:${linkedId}`, `get_thread:${messageId}`]);
  expect(validateSyncReports(bundle.reports, bundle.calls, linkedDossiers)[0].status).toBe("complete");
});
