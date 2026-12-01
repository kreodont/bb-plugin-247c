import { expect, it } from "vitest";
import { coverageHealth, isRoutineCoverageDeferral } from "./source-coverage-health.js";
import { emptyUpdaterHealth } from "./updater-health.js";
import type { SourceCoverage } from "./updater-health-contracts.js";

export const boundaryCoverage = (): SourceCoverage[] => [
  { source: "teams", status: "partial", collectedAt: "2026-12-01T08:00:00Z", since: "2026-12-01T07:12:00Z",
    fullyCheckedThrough: "2026-12-01T07:17:00Z", savedRecords: 2,
    gaps: ["Teams message 123: changed after this collection boundary; retained for the next run while other messages continue.", "1 messages are queued for full reading."],
    chatScan: { checked: 5, available: 5, excluded: 1, pendingMessages: 1 } },
  { source: "clickup", status: "partial", collectedAt: "2026-12-01T08:00:00Z", since: "2026-12-01T07:12:00Z",
    fullyCheckedThrough: "2026-12-01T07:17:00Z", savedRecords: 1,
    gaps: ["Task example: updated after the collection boundary; deferred to the next run."] },
];
const state = () => coverageHealth({ ...emptyUpdaterHealth(0), configured: true, sourceCoverage: boundaryCoverage(), nextRunAt: 1 })!;

it("recognizes only fresh boundary deferrals without changing coverage or checkpoints", () => {
  const data = state(), before = structuredClone(data);
  expect(isRoutineCoverageDeferral(data)).toBe(true);
  expect(data).toEqual(before);
  expect(data).toMatchObject({ status: "partial", alert: true });
  expect(isRoutineCoverageDeferral({ ...data, nextRunAt: null, running: true })).toBe(true);
});

it.each(["unknown-gap", "access-denied", "extra-queued", "missing-chats", "duplicate-reason", "empty-gaps", "stale", "unavailable", "budget", "no-next-run", "calendar", "analysis", "failed", "overdue"])("keeps warning for %s", scenario => {
  const data = state(), teams = data.sourceCoverage![0];
  if (scenario === "unknown-gap") teams.gaps.push("Another message could not be read.");
  if (scenario === "access-denied") teams.gaps[0] = "Teams message 123: FORBIDDEN";
  if (scenario === "extra-queued") { teams.chatScan!.pendingMessages = 2; teams.gaps[1] = "2 messages are queued for full reading."; }
  if (scenario === "missing-chats") teams.chatScan!.checked = 4;
  if (scenario === "duplicate-reason") { teams.chatScan!.pendingMessages = 2; teams.gaps = [teams.gaps[0], teams.gaps[0]]; }
  if (scenario === "empty-gaps") teams.gaps = [];
  if (scenario === "stale") teams.fullyCheckedThrough = "2026-11-30T08:00:00Z";
  if (scenario === "unavailable") data.sourceCoverage![1].status = "unavailable";
  if (scenario === "budget") data.sourceCoverage![1].budgetPause = { usedThisRun: 80, perRun: 80, usedLast24Hours: 80, per24Hours: 1000, resumesAt: null };
  if (scenario === "no-next-run") data.nextRunAt = null;
  if (scenario === "calendar") data.calendarAlert = true;
  if (scenario === "analysis") data.attentionBatches = 1;
  if (scenario === "failed") data.status = "failed";
  if (scenario === "overdue") data.status = "overdue";
  expect(isRoutineCoverageDeferral(data)).toBe(false);
});
