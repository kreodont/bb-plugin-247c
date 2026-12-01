import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { collectSources } from "./source-collector.js";
import type { SourceConnections } from "./source-connectors.js";
import type { SyncRun } from "./contracts.js";
import type { TaskDossier } from "./core/types.js";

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
    expect(bundle.reports[0].detail).toContain(`estimated at least ${estimate}`);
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
    "after:2026/11/29 before:2026/11/30", "after:2026/11/30 before:2026/12/01", "after:2026/12/01 before:2026/12/02",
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
